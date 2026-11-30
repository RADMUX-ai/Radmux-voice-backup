import {
  getApp,
  getApps,
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from 'firebase/app';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type Auth,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import {
  getToken as getFirebaseAppCheckTokenFromSdk,
  initializeAppCheck,
  ReCaptchaV3Provider,
  type AppCheck,
} from 'firebase/app-check';
import rawAppletConfig from '../../../firebase-applet-config.json';

/**
 * Architectural Guard (ADR-0002):
 * Firebase is strictly restricted to Authentication (ID tokens, custom bridge claims, App Check).
 * Cloud Firestore is NEVER imported or initialized in RADMUX.
 */
export const FIREBASE_FIRESTORE_DISABLED_BY_ADR_0002 = true as const;

export interface PublicFirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  messagingSenderId?: string;
  storageBucket?: string;
  source: 'env' | 'applet-config';
}

export interface FirebaseSignInAttemptResult {
  status: 'AUTHENTICATED' | 'REDIRECT_INITIATED' | 'BLOCKED' | 'ERROR';
  method: 'google-popup' | 'google-redirect' | 'email-password';
  user: User | null;
  code: string;
  messageFa: string;
  technicalDetail: string;
}

export interface FirebaseLiveProviderProbeResult {
  projectId: string;
  authorizedDomains: string[];
  currentHostname: string;
  currentHostnameAuthorized: boolean;
  googleProviderStatus: 'ACTIVE' | 'BLOCKED' | 'UNVERIFIED';
  googleProviderDetail: string;
  emailPasswordStatus: 'ACTIVE' | 'BLOCKED' | 'UNVERIFIED';
  emailPasswordDetail: string;
  probedAt: string;
}

function readRuntimeViteEnv(): Record<string, string | undefined> {
  try {
    const metaEnv = (import.meta as unknown as {env?: Record<string, string | undefined>}).env;
    return metaEnv ?? {};
  } catch {
    return {};
  }
}

export function resolvePublicFirebaseWebConfig(
  envOverride?: Record<string, string | undefined>,
  appletConfigOverride?: Partial<Record<string, string>>,
): PublicFirebaseWebConfig {
  const env = envOverride ?? readRuntimeViteEnv();
  const applet = (appletConfigOverride ?? rawAppletConfig ?? {}) as Partial<Record<string, string>>;

  const envApiKey = env.VITE_FIREBASE_API_KEY?.trim() ?? '';
  const envAuthDomain = env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ?? '';
  const envProjectId = env.VITE_FIREBASE_PROJECT_ID?.trim() ?? '';
  const envAppId = env.VITE_FIREBASE_APP_ID?.trim() ?? '';
  const envMessagingSenderId = env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ?? '';
  const envStorageBucket = env.VITE_FIREBASE_STORAGE_BUCKET?.trim() ?? '';

  const hasCompleteEnvConfig = Boolean(envApiKey && envAuthDomain && envProjectId && envAppId);

  const apiKey = hasCompleteEnvConfig ? envApiKey : (applet.apiKey?.trim() ?? '');
  const authDomain = hasCompleteEnvConfig ? envAuthDomain : (applet.authDomain?.trim() ?? '');
  const projectId = hasCompleteEnvConfig ? envProjectId : (applet.projectId?.trim() ?? '');
  const appId = hasCompleteEnvConfig ? envAppId : (applet.appId?.trim() ?? '');
  const messagingSenderId =
    (hasCompleteEnvConfig ? envMessagingSenderId : applet.messagingSenderId?.trim()) || undefined;
  const storageBucket =
    (hasCompleteEnvConfig ? envStorageBucket : applet.storageBucket?.trim()) || undefined;

  if (!apiKey || !authDomain || !projectId || !appId) {
    throw new Error(
      'پیکربندی عمومی Firebase Web کامل نیست (apiKey, authDomain, projectId, appId الزامی است).',
    );
  }

  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    messagingSenderId,
    storageBucket,
    source: hasCompleteEnvConfig ? 'env' : 'applet-config',
  };
}

export function toFirebaseOptions(config: PublicFirebaseWebConfig): FirebaseOptions {
  // Strictly omit firestoreDatabaseId to enforce ADR-0002 (PostgreSQL/Supabase is the sole database).
  const options: FirebaseOptions = {
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    appId: config.appId,
  };
  if (config.messagingSenderId) {
    options.messagingSenderId = config.messagingSenderId;
  }
  if (config.storageBucket) {
    options.storageBucket = config.storageBucket;
  }
  return options;
}

export function getFirebaseWebApp(configOverride?: PublicFirebaseWebConfig): FirebaseApp {
  if (getApps().length > 0 && !configOverride) {
    return getApp();
  }
  const config = configOverride ?? resolvePublicFirebaseWebConfig();
  const options = toFirebaseOptions(config);
  if (getApps().length > 0) {
    return getApp();
  }
  return initializeApp(options);
}

export function getFirebaseWebAuth(appOverride?: FirebaseApp): Auth {
  const app = appOverride ?? getFirebaseWebApp();
  return getAuth(app);
}

let cachedFirebaseAppCheck: AppCheck | null = null;

/** Resolve the optional public reCAPTCHA v3 site key without exposing any server secret. */
export function resolvePublicFirebaseAppCheckSiteKey(
  envOverride?: Record<string, string | undefined>,
): string | null {
  const env = envOverride ?? readRuntimeViteEnv();
  const siteKey = env.VITE_APP_CHECK_SITE_KEY?.trim() ?? '';
  return siteKey.length > 0 && siteKey.length <= 2048 ? siteKey : null;
}

/**
 * Returns a short-lived Firebase App Check token for protected custom-backend calls.
 * When no public site key is configured, returns null and preserves the existing
 * optional-enforcement rollout. Once a site key is configured, token failures
 * propagate so the caller cannot silently downgrade an enabled App Check flow.
 */
export async function getFirebaseAppCheckToken(): Promise<string | null> {
  const siteKey = resolvePublicFirebaseAppCheckSiteKey();
  if (!siteKey) return null;
  if (typeof window === 'undefined') {
    throw new Error('Firebase App Check can only be initialized in a browser runtime.');
  }

  if (!cachedFirebaseAppCheck) {
    cachedFirebaseAppCheck = initializeAppCheck(getFirebaseWebApp(), {
      provider: new ReCaptchaV3Provider(siteKey),
      isTokenAutoRefreshEnabled: true,
    });
  }

  const result = await getFirebaseAppCheckTokenFromSdk(cachedFirebaseAppCheck, false);
  const token = result.token.trim();
  if (!token || token.length > 12_000 || /[\\r\\n\\u0000-\\u001f\\u007f\\s]/.test(token)) {
    throw new Error('Firebase App Check returned a malformed token.');
  }
  return token;
}

/**
 * Safely initializes Firebase Web Auth inside an explicit error boundary so
 * callers (such as Customer Portal registration telemetry) can accurately
 * attribute initialization success or failure to `CUSTOMER_AUTH_INITIALIZATION`.
 */
export function ensureFirebaseWebAuthInitialized(authOverride?: Auth):
  | { readonly ok: true; readonly auth: Auth }
  | {
      readonly ok: false;
      readonly code: string;
      readonly messageFa: string;
      readonly error: unknown;
    } {
  try {
    const auth = authOverride ?? getFirebaseWebAuth();
    return { ok: true, auth };
  } catch (initErr) {
    const classified = classifyFirebaseAuthError(initErr, 'email-password');
    const code =
      classified.code === 'auth/unknown-error' ? 'FIREBASE_INIT_ERROR' : classified.code;
    return {
      ok: false,
      code,
      messageFa: classified.messageFa,
      error: initErr,
    };
  }
}

export function createGoogleAuthProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({prompt: 'select_account'});
  return provider;
}

export function isLikelyWebKitPopupRestricted(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/i.test(ua) || (ua.includes('Macintosh') && typeof document !== 'undefined' && 'ontouchend' in document);
  const isInAppWebView = /(FBAN|FBAV|Instagram|Line|MicroMessenger|CriOS|FxiOS)/i.test(ua);
  const isIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();
  return isIOS || isInAppWebView || isIframe;
}

export function shouldFallbackPopupToRedirect(error: unknown): boolean {
  const code = extractFirebaseErrorCode(error);
  return (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    code === 'auth/cancelled-popup-request' ||
    code === 'auth/web-storage-unsupported'
  );
}

export function extractFirebaseErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const maybeCode = (error as {code?: unknown}).code;
    if (typeof maybeCode === 'string' && maybeCode.trim().length > 0) {
      return maybeCode.trim();
    }
    const maybeMessage = (error as {message?: unknown}).message;
    if (typeof maybeMessage === 'string') {
      if (maybeMessage.includes('PASSWORD_LOGIN_DISABLED')) {
        return 'PASSWORD_LOGIN_DISABLED';
      }
      if (maybeMessage.includes('OPERATION_NOT_ALLOWED')) {
        return 'auth/operation-not-allowed';
      }
    }
  }
  return 'auth/unknown-error';
}

export function extractFirebaseErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (typeof error === 'object' && error !== null) {
    const maybeMessage = (error as {message?: unknown}).message;
    if (typeof maybeMessage === 'string' && maybeMessage.trim().length > 0) {
      return maybeMessage.trim();
    }
  }
  return String(error ?? 'Unknown Firebase authentication error');
}

export function classifyFirebaseAuthError(
  error: unknown,
  method: 'google-popup' | 'google-redirect' | 'email-password',
): Omit<FirebaseSignInAttemptResult, 'user'> {
  const rawCode = extractFirebaseErrorCode(error);
  const rawMessage = extractFirebaseErrorMessage(error);

  if (
    /did not match the expected pattern/i.test(rawMessage) ||
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'SyntaxError')
  ) {
    return {
      status: 'ERROR',
      method,
      code: 'FIREBASE_WEBKIT_SYNTAX_ERROR',
      messageFa:
        'مرورگر در پردازش درخواست احراز هویت با خطای سازگاری WebKit/Safari مواجه شد. لطفاً صفحه را تازه‌سازی کنید یا دوباره تلاش نمایید.',
      technicalDetail: 'WebKit DOMException SyntaxError classified safely.',
    };
  }

  if (
    rawCode === 'auth/requests-to-this-api-identitytoolkit-method-are-blocked' ||
    rawCode === 'auth/api-key-not-valid' ||
    rawMessage.includes('API_KEY_SERVICE_BLOCKED') ||
    rawMessage.includes('API key not valid')
  ) {
    return {
      status: 'BLOCKED',
      method,
      code: 'FIREBASE_API_KEY_RESTRICTION',
      messageFa:
        'کلید عمومی Firebase اجازهٔ فراخوانی سرویس Identity Toolkit را ندارد. محدودیت API Key در Google Cloud Console را بررسی کنید؛ APIهای Identity Toolkit و Secure Token باید برای همین کلید مجاز باشند.',
      technicalDetail: rawCode,
    };
  }

  if (rawCode === 'auth/network-request-failed') {
    return {
      status: 'ERROR',
      method,
      code: rawCode,
      messageFa:
        'ارتباط مرورگر با سرویس احراز هویت Firebase برقرار نشد. اتصال شبکه، دسترسی به identitytoolkit.googleapis.com و securetoken.googleapis.com، DNS و فیلترشکن را بررسی کنید و سپس دوباره تلاش کنید.',
      technicalDetail: rawCode,
    };
  }

  if (
    rawCode === 'auth/invalid-api-key' ||
    rawCode === 'auth/app-not-authorized' ||
    rawCode === 'auth/configuration-not-found' ||
    rawMessage.includes('پیکربندی عمومی Firebase Web کامل نیست')
  ) {
    return {
      status: 'BLOCKED',
      method,
      code: rawCode === 'auth/unknown-error' ? 'FIREBASE_INIT_ERROR' : rawCode,
      messageFa:
        'راه‌اندازی پیکربندی سرویس احراز هویت Firebase در مرورگر کامل نیست یا مسدود شده است.',
      technicalDetail: rawMessage,
    };
  }

  if (
    rawCode === 'PASSWORD_LOGIN_DISABLED' ||
    rawCode === 'auth/operation-not-allowed' ||
    rawMessage.includes('PASSWORD_LOGIN_DISABLED') ||
    rawMessage.includes('OPERATION_NOT_ALLOWED')
  ) {
    return {
      status: 'BLOCKED',
      method,
      code: 'PASSWORD_LOGIN_DISABLED',
      messageFa:
        'روش ورود Email/Password در حال حاضر در کنسول Firebase غیرفعال است (PASSWORD_LOGIN_DISABLED). تا زمان فعال‌سازی در Firebase Console این مسیر مسدود (BLOCKED) گزارش می‌شود.',
      technicalDetail: rawMessage,
    };
  }

  if (rawCode === 'auth/unauthorized-domain' || rawMessage.includes('UNAUTHORIZED_DOMAIN')) {
    return {
      status: 'BLOCKED',
      method,
      code: 'auth/unauthorized-domain',
      messageFa:
        'دامنه فعلی در فهرست Authorized Domains پروژه Firebase ثبت نشده است. دامنه Preview یا محلی باید در Firebase Authentication -> Settings -> Authorized domains اضافه شود.',
      technicalDetail: rawMessage,
    };
  }

  if (rawCode === 'auth/popup-closed-by-user') {
    return {
      status: 'ERROR',
      method,
      code: rawCode,
      messageFa:
        'پنجره ورود Google پیش از تکمیل احراز هویت بسته شد. در صورت محدودیت پنجره پاپ‌آپ در محیط iframe، از دکمه «ورود با تغییر مسیر (Redirect)» استفاده کنید.',
      technicalDetail: rawMessage,
    };
  }

  if (
    rawCode === 'auth/email-already-in-use' ||
    rawMessage.includes('EMAIL_EXISTS')
  ) {
    return {
      status: 'ERROR',
      method,
      code: 'auth/email-already-in-use',
      messageFa:
        'این ایمیل قبلاً ثبت شده است. لطفاً وارد حساب خود شوید یا از دکمه «ادامه با Google» استفاده کنید.',
      technicalDetail: rawMessage,
    };
  }

  if (
    rawCode === 'auth/account-exists-with-different-credential' ||
    rawMessage.includes('FEDERATED_USER_ID_ALREADY_LINKED')
  ) {
    return {
      status: 'ERROR',
      method,
      code: 'auth/account-exists-with-different-credential',
      messageFa:
        'این ایمیل قبلاً با روش دیگری (مانند Google یا رمز عبور) ثبت شده است. لطفاً با همان روش وارد شوید.',
      technicalDetail: rawMessage,
    };
  }

  if (rawCode === 'auth/weak-password' || rawMessage.includes('WEAK_PASSWORD')) {
    return {
      status: 'ERROR',
      method,
      code: 'auth/weak-password',
      messageFa: 'رمز عبور انتخاب‌شده کوتاه است. لطفاً حداقل ۶ کاراکتر وارد کنید.',
      technicalDetail: rawMessage,
    };
  }

  if (
    rawCode === 'auth/invalid-credential' ||
    rawCode === 'auth/wrong-password' ||
    rawCode === 'auth/user-not-found' ||
    rawCode === 'auth/invalid-email'
  ) {
    return {
      status: 'ERROR',
      method,
      code: rawCode,
      messageFa: 'ایمیل یا رمز عبور واردشده معتبر نیست یا کاربر در Firebase یافت نشد.',
      technicalDetail: rawMessage,
    };
  }

  if (rawCode === 'auth/user-disabled') {
    return {
      status: 'BLOCKED',
      method,
      code: rawCode,
      messageFa: 'حساب کاربری در Firebase غیرفعال شده است (auth/user-disabled).',
      technicalDetail: rawMessage,
    };
  }

  if (rawCode === 'auth/too-many-requests') {
    return {
      status: 'ERROR',
      method,
      code: rawCode,
      messageFa:
        'تعداد تلاش‌های ناموفق بیش از حد مجاز بوده است. لطفاً چند دقیقه صبر کرده و دوباره تلاش کنید.',
      technicalDetail: rawMessage,
    };
  }

  return {
    status: 'ERROR',
    method,
    code: rawCode,
    messageFa: `احراز هویت Firebase ناموفق بود. کد خطا: ${rawCode}. این کد برای تشخیص دقیق مشکل ثبت شده است؛ لطفاً دوباره تلاش کنید یا گزارش فنی را به پشتیبانی بدهید.`,
    // Keep raw provider messages out of the UI because they may contain request metadata.
    technicalDetail: rawCode,
  };
}

export async function signInWithGoogleWithRedirectFallback(options?: {
  auth?: Auth;
  preferRedirect?: boolean;
  signInPopupFn?: typeof signInWithPopup;
  signInRedirectFn?: typeof signInWithRedirect;
}): Promise<FirebaseSignInAttemptResult> {
  let auth: Auth;
  let provider: GoogleAuthProvider;
  try {
    auth = options?.auth ?? getFirebaseWebAuth();
    provider = createGoogleAuthProvider();
  } catch (initErr) {
    return {
      ...classifyFirebaseAuthError(initErr, 'google-popup'),
      code:
        extractFirebaseErrorCode(initErr) === 'auth/unknown-error'
          ? 'FIREBASE_INIT_ERROR'
          : extractFirebaseErrorCode(initErr),
      user: null,
    };
  }

  const popupFn = options?.signInPopupFn ?? signInWithPopup;
  const redirectFn = options?.signInRedirectFn ?? signInWithRedirect;
  const shouldPreferRedirect =
    options?.preferRedirect ?? (!options?.signInPopupFn && isLikelyWebKitPopupRestricted());

  if (shouldPreferRedirect) {
    try {
      await redirectFn(auth, provider);
      return {
        status: 'REDIRECT_INITIATED',
        method: 'google-redirect',
        user: null,
        code: 'REDIRECT_INITIATED',
        messageFa: 'در حال انتقال به صفحه احراز هویت Google (Redirect)...',
        technicalDetail: 'signInWithRedirect initiated safely for current browser runtime.',
      };
    } catch (redirectErr) {
      return {
        ...classifyFirebaseAuthError(redirectErr, 'google-redirect'),
        user: null,
      };
    }
  }

  try {
    const credential = await popupFn(auth, provider);
    return {
      status: 'AUTHENTICATED',
      method: 'google-popup',
      user: credential.user,
      code: 'AUTHENTICATED',
      messageFa: 'احراز هویت Google با موفقیت انجام شد.',
      technicalDetail: 'Authenticated via Google popup.',
    };
  } catch (popupErr) {
    if (shouldFallbackPopupToRedirect(popupErr)) {
      try {
        await redirectFn(auth, provider);
        return {
          status: 'REDIRECT_INITIATED',
          method: 'google-redirect',
          user: null,
          code: 'REDIRECT_FALLBACK_INITIATED',
          messageFa:
            'پنجره پاپ‌آپ توسط مرورگر یا iframe محدود شد؛ انتقال خودکار به مسیر Redirect انجام شد.',
          technicalDetail: `Fallback from ${extractFirebaseErrorCode(popupErr)} to signInWithRedirect.`,
        };
      } catch (redirectErr) {
        return {
          ...classifyFirebaseAuthError(redirectErr, 'google-redirect'),
          user: null,
        };
      }
    }

    return {
      ...classifyFirebaseAuthError(popupErr, 'google-popup'),
      user: null,
    };
  }
}

export async function consumeGoogleRedirectResult(options?: {
  auth?: Auth;
  getRedirectResultFn?: typeof getRedirectResult;
}): Promise<FirebaseSignInAttemptResult | null> {
  let auth: Auth;
  try {
    auth = options?.auth ?? getFirebaseWebAuth();
  } catch (initErr) {
    return {
      ...classifyFirebaseAuthError(initErr, 'google-redirect'),
      code:
        extractFirebaseErrorCode(initErr) === 'auth/unknown-error'
          ? 'FIREBASE_INIT_ERROR'
          : extractFirebaseErrorCode(initErr),
      user: null,
    };
  }
  const redirectResultFn = options?.getRedirectResultFn ?? getRedirectResult;

  try {
    const credential = await redirectResultFn(auth);
    if (!credential || !credential.user) {
      return null;
    }
    return {
      status: 'AUTHENTICATED',
      method: 'google-redirect',
      user: credential.user,
      code: 'AUTHENTICATED_FROM_REDIRECT',
      messageFa: 'احراز هویت Google پس از بازگشت از Redirect تکمیل شد.',
      technicalDetail: 'Authenticated via Google redirect result.',
    };
  } catch (err) {
    return {
      ...classifyFirebaseAuthError(err, 'google-redirect'),
      user: null,
    };
  }
}

export async function signInWithEmailPassword(
  email: string,
  password: string,
  options?: {
    auth?: Auth;
    signInEmailFn?: typeof signInWithEmailAndPassword;
  },
): Promise<FirebaseSignInAttemptResult> {
  const normalizedEmail = email.trim();
  if (!normalizedEmail || !password) {
    return {
      status: 'ERROR',
      method: 'email-password',
      user: null,
      code: 'auth/missing-credentials',
      messageFa: 'لطفاً ایمیل و رمز عبور را به صورت کامل وارد کنید.',
      technicalDetail: 'Email and password must both be non-empty.',
    };
  }

  let auth: Auth;
  try {
    auth = options?.auth ?? getFirebaseWebAuth();
  } catch (initErr) {
    return {
      ...classifyFirebaseAuthError(initErr, 'email-password'),
      code:
        extractFirebaseErrorCode(initErr) === 'auth/unknown-error'
          ? 'FIREBASE_INIT_ERROR'
          : extractFirebaseErrorCode(initErr),
      user: null,
    };
  }
  const emailFn = options?.signInEmailFn ?? signInWithEmailAndPassword;

  try {
    const credential = await emailFn(auth, normalizedEmail, password);
    return {
      status: 'AUTHENTICATED',
      method: 'email-password',
      user: credential.user,
      code: 'AUTHENTICATED',
      messageFa: 'احراز هویت با ایمیل و رمز عبور با موفقیت انجام شد.',
      technicalDetail: 'Authenticated via Email/Password.',
    };
  } catch (err) {
    return {
      ...classifyFirebaseAuthError(err, 'email-password'),
      user: null,
    };
  }
}

export async function registerWithEmailPassword(
  email: string,
  password: string,
  displayName?: string,
  options?: {
    auth?: Auth;
    createEmailFn?: typeof createUserWithEmailAndPassword;
    updateProfileFn?: typeof updateProfile;
  },
): Promise<FirebaseSignInAttemptResult> {
  const normalizedEmail = email.trim();
  if (!normalizedEmail || !password) {
    return {
      status: 'ERROR',
      method: 'email-password',
      user: null,
      code: 'auth/missing-credentials',
      messageFa: 'لطفاً ایمیل و رمز عبور را به صورت کامل وارد کنید.',
      technicalDetail: 'Email and password must both be non-empty.',
    };
  }
  if (password.length < 6) {
    return {
      status: 'ERROR',
      method: 'email-password',
      user: null,
      code: 'auth/weak-password',
      messageFa: 'رمز عبور باید حداقل ۶ کاراکتر باشد.',
      technicalDetail: 'Password shorter than 6 characters.',
    };
  }

  let auth: Auth;
  try {
    auth = options?.auth ?? getFirebaseWebAuth();
  } catch (initErr) {
    return {
      ...classifyFirebaseAuthError(initErr, 'email-password'),
      code:
        extractFirebaseErrorCode(initErr) === 'auth/unknown-error'
          ? 'FIREBASE_INIT_ERROR'
          : extractFirebaseErrorCode(initErr),
      user: null,
    };
  }
  const createFn = options?.createEmailFn ?? createUserWithEmailAndPassword;
  const profileFn = options?.updateProfileFn ?? updateProfile;

  try {
    const credential = await createFn(auth, normalizedEmail, password);
    if (displayName && displayName.trim()) {
      try {
        await profileFn(credential.user, { displayName: displayName.trim() });
      } catch {
        // Non-fatal profile display name update
      }
    }
    try {
      await sendEmailVerification(credential.user);
    } catch {
      // Non-fatal in test/offline mode
    }
    return {
      status: 'AUTHENTICATED',
      method: 'email-password',
      user: credential.user,
      code: 'AUTHENTICATED',
      messageFa: 'حساب کاربری شما با موفقیت ایجاد شد و ایمیل تایید ارسال گردید.',
      technicalDetail: 'Registered via Email/Password.',
    };
  } catch (err) {
    return {
      ...classifyFirebaseAuthError(err, 'email-password'),
      user: null,
    };
  }
}

export async function sendVerificationEmailToCurrentUser(
  userOverride?: User | null,
): Promise<{ sent: boolean; messageFa: string }> {
  let user: User | null;
  try {
    user = userOverride ?? getFirebaseWebAuth().currentUser;
  } catch {
    return {
      sent: false,
      messageFa: 'راه‌اندازی سرویس احراز هویت برای ارسال ایمیل تایید ممکن نشد.',
    };
  }
  if (!user) {
    return {
      sent: false,
      messageFa: 'نشست فعال Firebase برای ارسال ایمیل تایید وجود ندارد.',
    };
  }
  if (user.emailVerified) {
    return {
      sent: true,
      messageFa: 'نشانی ایمیل شما قبلاً تایید شده است.',
    };
  }
  try {
    await sendEmailVerification(user);
    return {
      sent: true,
      messageFa: 'لینک تایید ایمیل به نشانی ثبت‌شده شما ارسال شد.',
    };
  } catch (err) {
    const classified = classifyFirebaseAuthError(err, 'email-password');
    return {
      sent: false,
      messageFa: classified.messageFa || 'امکان ارسال ایمیل تایید در این لحظه وجود نداشت.',
    };
  }
}

export async function sendPasswordReset(
  email: string,
  options?: { auth?: Auth },
): Promise<{ ok: boolean; code: string; messageFa: string }> {
  const normalized = email.trim();
  if (!normalized || !normalized.includes('@')) {
    return {
      ok: false,
      code: 'auth/invalid-email',
      messageFa: 'لطفاً یک نشانی ایمیل معتبر وارد کنید.',
    };
  }
  let auth: Auth;
  try {
    auth = options?.auth ?? getFirebaseWebAuth();
  } catch (initErr) {
    const classified = classifyFirebaseAuthError(initErr, 'email-password');
    return {
      ok: false,
      code: classified.code === 'auth/unknown-error' ? 'FIREBASE_INIT_ERROR' : classified.code,
      messageFa: classified.messageFa,
    };
  }
  try {
    await sendPasswordResetEmail(auth, normalized);
    return {
      ok: true,
      code: 'RESET_EMAIL_SENT',
      messageFa: 'لینک بازیابی رمز عبور به ایمیل واردشده ارسال شد.',
    };
  } catch (err) {
    const code = extractFirebaseErrorCode(err);
    const classified = classifyFirebaseAuthError(err, 'email-password');
    return {
      ok: false,
      code,
      messageFa: classified.messageFa,
    };
  }
}

export async function signOutFirebaseUser(options?: {
  auth?: Auth;
  signOutFn?: typeof signOut;
}): Promise<{ readonly ok: boolean; readonly code: string; readonly messageFa?: string }> {
  const init = ensureFirebaseWebAuthInitialized(options?.auth);
  if (!init.ok) {
    return {
      ok: false,
      code: init.code,
      messageFa: init.messageFa,
    };
  }
  const fn = options?.signOutFn ?? signOut;
  try {
    await fn(init.auth);
    return { ok: true, code: 'SIGNED_OUT' };
  } catch (err) {
    const classified = classifyFirebaseAuthError(err, 'email-password');
    return {
      ok: false,
      code: classified.code,
      messageFa: classified.messageFa,
    };
  }
}

export function subscribeToFirebaseAuthState(
  listener: (user: User | null) => void,
  options?: {
    auth?: Auth;
    onAuthStateChangedFn?: typeof onAuthStateChanged;
    onError?: (failure: {
      readonly code: string;
      readonly messageFa: string;
      readonly error: unknown;
    }) => void;
  },
): Unsubscribe {
  const init = ensureFirebaseWebAuthInitialized(options?.auth);
  if (!init.ok) {
    options?.onError?.({
      code: init.code,
      messageFa: init.messageFa,
      error: init.error,
    });
    // Notify listener with null so UI auth-initialization gates never stay stuck pending
    try {
      listener(null);
    } catch {
      // Listener errors must not break unmount contract
    }
    return () => {};
  }

  const subscribeFn = options?.onAuthStateChangedFn ?? onAuthStateChanged;
  try {
    return subscribeFn(
      init.auth,
      listener,
      (authErr) => {
        const classified = classifyFirebaseAuthError(authErr, 'email-password');
        options?.onError?.({
          code: classified.code,
          messageFa: classified.messageFa,
          error: authErr,
        });
      },
    );
  } catch (subErr) {
    const classified = classifyFirebaseAuthError(subErr, 'email-password');
    options?.onError?.({
      code: classified.code,
      messageFa: classified.messageFa,
      error: subErr,
    });
    try {
      listener(null);
    } catch {
      // Ignore listener failure during fallback
    }
    return () => {};
  }
}

export async function probeFirebaseProvidersLive(options?: {
  apiKey?: string;
  projectId?: string;
  currentHostname?: string;
  fetchImpl?: typeof fetch;
}): Promise<FirebaseLiveProviderProbeResult> {
  const config = resolvePublicFirebaseWebConfig();
  const apiKey = options?.apiKey ?? config.apiKey;
  const projectId = options?.projectId ?? config.projectId;
  const currentHostname =
    options?.currentHostname ??
    (typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'localhost');
  const fetchImpl = options?.fetchImpl ?? fetch;

  let authorizedDomains: string[] = [];
  let googleProviderStatus: 'ACTIVE' | 'BLOCKED' | 'UNVERIFIED' = 'UNVERIFIED';
  let googleProviderDetail = 'بررسی نشده';
  let emailPasswordStatus: 'ACTIVE' | 'BLOCKED' | 'UNVERIFIED' = 'UNVERIFIED';
  let emailPasswordDetail = 'بررسی نشده';

  try {
    const configRes = await fetchImpl(
      `https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig?key=${encodeURIComponent(apiKey)}`,
      {method: 'GET', cache: 'no-store'},
    );
    if (configRes.ok) {
      const data = (await configRes.json()) as {authorizedDomains?: unknown};
      if (Array.isArray(data.authorizedDomains)) {
        authorizedDomains = data.authorizedDomains.filter(
          (item): item is string => typeof item === 'string',
        );
      }
    }
  } catch (err) {
    googleProviderDetail = `خطا در خواندن getProjectConfig: ${extractFirebaseErrorMessage(err)}`;
  }

  try {
    const continueUri = `https://${config.authDomain}/__/auth/handler`;
    const googleRes = await fetchImpl(
      `https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          continueUri,
          providerId: 'google.com',
        }),
      },
    );
    const googlePayload = (await googleRes.json()) as {
      authUri?: unknown;
      error?: {message?: string};
    };
    if (googleRes.ok && typeof googlePayload.authUri === 'string' && googlePayload.authUri.length > 0) {
      googleProviderStatus = 'ACTIVE';
      googleProviderDetail = 'فعال و آماده (Google OAuth 2.0 authUri verified)';
    } else {
      const googleErrorCode = (googlePayload.error?.message ?? '').toUpperCase();
      const providerExplicitlyDisabled =
        googleErrorCode.includes('OPERATION_NOT_ALLOWED') ||
        googleErrorCode.includes('PROVIDER_DISABLED');

      // Only a provider-specific rejection proves that Google Sign-In is disabled.
      // API-key restrictions, project configuration issues, and transient service
      // failures are UNVERIFIED: they must not disable the Google login action.
      googleProviderStatus = providerExplicitlyDisabled ? 'BLOCKED' : 'UNVERIFIED';
      googleProviderDetail = googlePayload.error?.message ?? `HTTP ${googleRes.status}`;
    }
  } catch (err) {
    googleProviderStatus = 'UNVERIFIED';
    googleProviderDetail = extractFirebaseErrorMessage(err);
  }

  try {
    const pwRes = await fetchImpl(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          email: 'probe-nonexistent-check@radmux.local',
          password: 'ProbeCheckOnly_NotARealUser_99!',
          returnSecureToken: false,
        }),
      },
    );
    const pwPayload = (await pwRes.json()) as {
      error?: {message?: string};
    };
    const errMsg = pwPayload.error?.message ?? '';
    if (errMsg.includes('PASSWORD_LOGIN_DISABLED') || errMsg.includes('OPERATION_NOT_ALLOWED')) {
      emailPasswordStatus = 'BLOCKED';
      emailPasswordDetail = 'BLOCKED (PASSWORD_LOGIN_DISABLED in Firebase Console)';
    } else if (
      errMsg.includes('EMAIL_NOT_FOUND') ||
      errMsg.includes('INVALID_LOGIN_CREDENTIALS') ||
      errMsg.includes('INVALID_PASSWORD') ||
      pwRes.ok
    ) {
      emailPasswordStatus = 'ACTIVE';
      emailPasswordDetail = 'فعال در کنسول Firebase (Email/Password Provider Enabled)';
    } else {
      emailPasswordStatus = 'UNVERIFIED';
      emailPasswordDetail = errMsg || `HTTP ${pwRes.status}`;
    }
  } catch (err) {
    emailPasswordStatus = 'UNVERIFIED';
    emailPasswordDetail = extractFirebaseErrorMessage(err);
  }

  const currentHostnameAuthorized = authorizedDomains.includes(currentHostname);

  return {
    projectId,
    authorizedDomains,
    currentHostname,
    currentHostnameAuthorized,
    googleProviderStatus,
    googleProviderDetail,
    emailPasswordStatus,
    emailPasswordDetail,
    probedAt: new Date().toISOString(),
  };
}
