/**
 * Instrumented, fail-closed Customer Portal registration, login, and Google
 * redirect-recovery orchestrator.
 *
 * Security & privacy invariants:
 * - Captures ONLY safe, PII-free stage diagnostics (stage ID, operation, status,
 *   error class/name, safe error code, HTTP status, Content-Type, body
 *   classification, API origin, correlation ID).
 * - Never records email, password, Firebase UID, ID tokens, Authorization
 *   headers, API keys, private URLs, or personal request bodies.
 * - Never propagates raw browser exception strings (`err.message`) to UI.
 * - Never establishes a customer session when backend association fails.
 * - Prevents duplicate concurrent association requests via an explicit flight
 *   guard.
 */

import {
  associateV1CustomerPortalAccount,
  classifyCustomerAuthFailure,
  createSafeCorrelationId,
  CustomerPortalApiError,
  fetchV1CustomerPortalOverview,
  updateV1CustomerPortalProfile,
  type ClassifiedCustomerAuthError,
  type CustomerAuthDiagnosticTrace,
  type CustomerAuthStageRecord,
  type CustomerRegistrationStage,
  type PortalCallerSessionOptions,
  type V1CustomerPortalAccountDto,
  type V1CustomerPortalOverviewDto,
} from '../../lib/api/v1-client.ts';
import {
  ensureFirebaseWebAuthInitialized,
  registerWithEmailPassword,
  signInWithEmailPassword,
  type FirebaseSignInAttemptResult,
} from '../../lib/firebase/client.ts';

export interface CustomerSessionCandidate {
  readonly idToken: string | null;
  readonly portalUid: string;
  readonly customerId: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string;
  readonly companyName: string;
  readonly tenantSlug: string;
  readonly identityKey: 'firebase_google' | 'firebase_email' | 'sandbox_isolated' | 'custom';
  readonly verifiedAtIso: string;
}

export interface FirebaseAuthUserLike {
  readonly email?: string | null;
  readonly displayName?: string | null;
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

export interface CustomerAuthFlowDependencies {
  readonly initializeFirebaseAuthFn?: () => Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly code: string; readonly messageFa?: string; readonly error?: unknown }
  >;
  readonly registerWithEmailPasswordFn?: (
    email: string,
    password: string,
    displayName?: string,
  ) => Promise<FirebaseSignInAttemptResult>;
  readonly signInWithEmailPasswordFn?: (
    email: string,
    password: string,
  ) => Promise<FirebaseSignInAttemptResult>;
  readonly associateAccountFn?: (
    input: {
      readonly claimToken?: string;
      readonly fullName?: string;
      readonly phone?: string;
      readonly companyName?: string;
    },
    options?: PortalCallerSessionOptions,
  ) => Promise<V1CustomerPortalOverviewDto>;
  readonly fetchOverviewFn?: (
    options?: PortalCallerSessionOptions,
  ) => Promise<V1CustomerPortalOverviewDto>;
  readonly updateProfileFn?: (
    patch: {
      readonly privacyConsent?: boolean;
      readonly recordingConsent?: boolean;
      readonly consentPreferences?: Partial<V1CustomerPortalAccountDto['consentPreferences']>;
    },
    options?: PortalCallerSessionOptions,
  ) => Promise<V1CustomerPortalAccountDto>;
}

export type CustomerAuthFlowResult =
  | {
      readonly ok: true;
      readonly session: CustomerSessionCandidate;
      readonly trace: CustomerAuthDiagnosticTrace;
    }
  | {
      readonly ok: false;
      readonly error: ClassifiedCustomerAuthError;
      readonly trace: CustomerAuthDiagnosticTrace;
      readonly firebaseUserAuthenticated: boolean;
    };

/**
 * Prevents duplicate concurrent customer association calls during double-click
 * submits or duplicate React StrictMode redirect-recovery effects.
 */
export class CustomerAuthFlightGuard {
  private activePromise: Promise<CustomerAuthFlowResult> | null = null;
  private completedRedirectKeys = new Set<string>();

  public isRunning(): boolean {
    return this.activePromise !== null;
  }

  public runExclusive(
    task: () => Promise<CustomerAuthFlowResult>,
  ): Promise<CustomerAuthFlowResult> {
    if (this.activePromise) {
      return this.activePromise;
    }
    const promise = task().finally(() => {
      if (this.activePromise === promise) {
        this.activePromise = null;
      }
    });
    this.activePromise = promise;
    return promise;
  }

  public claimRedirectKeyOnce(key: string): boolean {
    if (this.completedRedirectKeys.has(key)) {
      return false;
    }
    this.completedRedirectKeys.add(key);
    return true;
  }
}

function makeStageRecord(params: {
  readonly stage: CustomerRegistrationStage;
  readonly operation: string;
  readonly status: CustomerAuthStageRecord['status'];
  readonly correlationId: string;
  readonly error?: ClassifiedCustomerAuthError | null;
}): CustomerAuthStageRecord {
  return {
    stage: params.stage,
    operation: params.operation,
    status: params.status,
    errorClass: params.error?.errorClass ?? null,
    errorName: params.error?.errorName ?? null,
    safeErrorCode: params.error?.safeErrorCode ?? null,
    httpStatus: params.error?.httpStatus ?? null,
    contentType: params.error?.contentType ?? null,
    bodyClassification: params.error?.bodyClassification ?? null,
    apiOrigin: params.error?.apiOrigin ?? null,
    correlationId: params.error?.correlationId ?? params.correlationId,
    recordedAtIso: new Date().toISOString(),
  };
}

/**
 * Finalizes an authenticated Firebase (or controlled test) user against the
 * Customer Portal backend with full PII-free stage telemetry.
 */
export async function executeVerifiedPortalSessionFlow(params: {
  readonly flow: CustomerAuthDiagnosticTrace['flow'];
  readonly tenantSlug: string;
  readonly firebaseUser?: FirebaseAuthUserLike | null;
  readonly presetIdToken?: string | null;
  readonly presetPortalUid?: string;
  readonly email: string;
  readonly fullName?: string;
  readonly phone?: string;
  readonly companyName?: string;
  readonly claimToken?: string;
  readonly identityKey: CustomerSessionCandidate['identityKey'];
  readonly applyConsents?: boolean;
  readonly consents?: {
    readonly privacyConsent: boolean;
    readonly recordingConsent: boolean;
    readonly aiConversationStorage: boolean;
  };
  readonly correlationId?: string;
  readonly priorStages?: readonly CustomerAuthStageRecord[];
  readonly deps?: CustomerAuthFlowDependencies;
}): Promise<CustomerAuthFlowResult> {
  const correlationId = params.correlationId?.trim() || createSafeCorrelationId('rmx');
  const stages: CustomerAuthStageRecord[] = [...(params.priorStages ?? [])];
  const effectiveSlug = params.tenantSlug.trim() || 'arasb-diesel';
  const associateFn = params.deps?.associateAccountFn ?? associateV1CustomerPortalAccount;
  const fetchOverviewFn = params.deps?.fetchOverviewFn ?? fetchV1CustomerPortalOverview;
  const updateProfileFn = params.deps?.updateProfileFn ?? updateV1CustomerPortalProfile;

  let resolvedIdToken: string | null = params.presetIdToken ?? null;

  // Stage: FIREBASE_ID_TOKEN_REFRESH
  if (params.firebaseUser) {
    stages.push(
      makeStageRecord({
        stage: 'FIREBASE_ID_TOKEN_REFRESH',
        operation: 'user.getIdToken(true)',
        status: 'attempted',
        correlationId,
      }),
    );
    try {
      const freshToken = await params.firebaseUser.getIdToken(true);
      if (typeof freshToken !== 'string' || freshToken.trim().length === 0) {
        throw new Error('EMPTY_FIREBASE_ID_TOKEN');
      }
      resolvedIdToken = freshToken.trim();
      stages.push(
        makeStageRecord({
          stage: 'FIREBASE_ID_TOKEN_REFRESH',
          operation: 'user.getIdToken(true)',
          status: 'succeeded',
          correlationId,
        }),
      );
    } catch (tokenErr) {
      const classified = classifyCustomerAuthFailure({
        error: tokenErr,
        stage: 'FIREBASE_ID_TOKEN_REFRESH',
        operation: 'user.getIdToken(true)',
        correlationId,
      });
      stages.push(
        makeStageRecord({
          stage: 'FIREBASE_ID_TOKEN_REFRESH',
          operation: 'user.getIdToken(true)',
          status: 'failed',
          correlationId,
          error: classified,
        }),
      );
      return {
        ok: false,
        error: classified,
        firebaseUserAuthenticated: true,
        trace: {
          correlationId,
          flow: params.flow,
          stages,
          failingStage: 'FIREBASE_ID_TOKEN_REFRESH',
        },
      };
    }
  } else {
    stages.push(
      makeStageRecord({
        stage: 'FIREBASE_ID_TOKEN_REFRESH',
        operation: 'user.getIdToken(true)',
        status: 'skipped',
        correlationId,
      }),
    );
  }

  // Stage: CUSTOMER_PORTAL_ASSOCIATE
  const trimmedClaim = params.claimToken?.trim() || undefined;
  const shouldAssociate = Boolean(
    params.fullName?.trim() ||
      params.phone?.trim() ||
      params.companyName?.trim() ||
      trimmedClaim ||
      params.flow === 'register',
  );
  const associateOperation = shouldAssociate
    ? 'POST /api/v1/portal/auth/associate'
    : 'GET /api/v1/portal/me';

  stages.push(
    makeStageRecord({
      stage: 'CUSTOMER_PORTAL_ASSOCIATE',
      operation: associateOperation,
      status: 'attempted',
      correlationId,
    }),
  );

  let overview: V1CustomerPortalOverviewDto;
  try {
    // Keep personal profile fields in the POST JSON body rather than duplicating them into headers.
    const callerOpts: PortalCallerSessionOptions = {
      idToken: resolvedIdToken,
      portalUid: resolvedIdToken ? undefined : params.presetPortalUid,
      tenantSlug: effectiveSlug,
      claimToken: shouldAssociate ? undefined : trimmedClaim,
      email: resolvedIdToken ? undefined : params.email,
      correlationId,
    };

    overview = shouldAssociate
      ? await associateFn(
          {
            claimToken: trimmedClaim,
            fullName: params.fullName?.trim() || undefined,
            phone: params.phone?.trim() || undefined,
            companyName: params.companyName?.trim() || undefined,
          },
          callerOpts,
        )
      : await fetchOverviewFn(callerOpts);

    if (!overview || !overview.account || !overview.account.firebaseUid) {
      throw new CustomerPortalApiError({
        category: 'invalid_json_response',
        stage: 'CUSTOMER_PORTAL_ASSOCIATE',
        operation: associateOperation,
        safeErrorCode: 'PORTAL_OVERVIEW_MALFORMED',
        correlationId,
        userMessageFa: `ساختار اطلاعات حساب دریافتی از سرور کامل نبود (کد پیگیری: ${correlationId}).`,
      });
    }

    stages.push(
      makeStageRecord({
        stage: 'CUSTOMER_PORTAL_ASSOCIATE',
        operation: associateOperation,
        status: 'succeeded',
        correlationId,
      }),
    );
  } catch (assocErr) {
    const classified = classifyCustomerAuthFailure({
      error: assocErr,
      stage: 'CUSTOMER_PORTAL_ASSOCIATE',
      operation: associateOperation,
      correlationId,
    });
    stages.push(
      makeStageRecord({
        stage: 'CUSTOMER_PORTAL_ASSOCIATE',
        operation: associateOperation,
        status: 'failed',
        correlationId,
        error: classified,
      }),
    );
    return {
      ok: false,
      error: classified,
      firebaseUserAuthenticated: Boolean(params.firebaseUser),
      trace: {
        correlationId,
        flow: params.flow,
        stages,
        failingStage: 'CUSTOMER_PORTAL_ASSOCIATE',
      },
    };
  }

  // Stage: CUSTOMER_PROFILE_UPDATE (consents on registration)
  if (params.applyConsents && params.consents) {
    stages.push(
      makeStageRecord({
        stage: 'CUSTOMER_PROFILE_UPDATE',
        operation: 'PATCH /api/v1/portal/profile',
        status: 'attempted',
        correlationId,
      }),
    );
    try {
      await updateProfileFn(
        {
          privacyConsent: params.consents.privacyConsent,
          recordingConsent: params.consents.recordingConsent,
          consentPreferences: {
            aiConversationStorage: params.consents.aiConversationStorage,
            voiceTranscriptStorage: params.consents.recordingConsent,
          },
        },
        {
          idToken: resolvedIdToken,
          portalUid: params.presetPortalUid ?? overview.account.firebaseUid,
          tenantSlug: effectiveSlug,
          email: params.email,
          correlationId,
        },
      );
      stages.push(
        makeStageRecord({
          stage: 'CUSTOMER_PROFILE_UPDATE',
          operation: 'PATCH /api/v1/portal/profile',
          status: 'succeeded',
          correlationId,
        }),
      );
    } catch (profileErr) {
      const classified = classifyCustomerAuthFailure({
        error: profileErr,
        stage: 'CUSTOMER_PROFILE_UPDATE',
        operation: 'PATCH /api/v1/portal/profile',
        correlationId,
      });
      stages.push(
        makeStageRecord({
          stage: 'CUSTOMER_PROFILE_UPDATE',
          operation: 'PATCH /api/v1/portal/profile',
          status: 'failed',
          correlationId,
          error: classified,
        }),
      );
      return {
        ok: false,
        error: classified,
        firebaseUserAuthenticated: Boolean(params.firebaseUser),
        trace: {
          correlationId,
          flow: params.flow,
          stages,
          failingStage: 'CUSTOMER_PROFILE_UPDATE',
        },
      };
    }
  } else {
    stages.push(
      makeStageRecord({
        stage: 'CUSTOMER_PROFILE_UPDATE',
        operation: 'PATCH /api/v1/portal/profile',
        status: 'skipped',
        correlationId,
      }),
    );
  }

  // Stage: CUSTOMER_SESSION_ESTABLISH
  stages.push(
    makeStageRecord({
      stage: 'CUSTOMER_SESSION_ESTABLISH',
      operation: 'establishCustomerSession',
      status: 'succeeded',
      correlationId,
    }),
  );

  return {
    ok: true,
    session: {
      idToken: resolvedIdToken,
      portalUid: overview.account.firebaseUid,
      customerId: overview.account.customerId,
      email: overview.account.email || params.email,
      fullName: overview.account.fullName || params.fullName?.trim() || 'مشتری درگاه آنلاین',
      phone: overview.account.phone || params.phone?.trim() || '',
      companyName: overview.account.companyName || params.companyName?.trim() || '',
      tenantSlug: effectiveSlug,
      identityKey: params.identityKey,
      verifiedAtIso: new Date().toISOString(),
    },
    trace: {
      correlationId,
      flow: params.flow,
      stages,
      failingStage: null,
    },
  };
}

/**
 * Executes the full Email/Password Customer Registration or Login sequence
 * starting from `CUSTOMER_AUTH_INITIALIZATION` -> `FIREBASE_CREATE_ACCOUNT` /
 * `FIREBASE_SIGN_IN` -> `FIREBASE_ID_TOKEN_REFRESH` ->
 * `CUSTOMER_PORTAL_ASSOCIATE` -> `CUSTOMER_PROFILE_UPDATE` ->
 * `CUSTOMER_SESSION_ESTABLISH`.
 */
export async function executeCustomerEmailPasswordFlow(params: {
  readonly mode: 'register' | 'login';
  readonly tenantSlug: string;
  readonly email: string;
  readonly password: string;
  readonly fullName?: string;
  readonly phone?: string;
  readonly companyName?: string;
  readonly claimToken?: string;
  readonly consents?: {
    readonly privacyConsent: boolean;
    readonly recordingConsent: boolean;
    readonly aiConversationStorage: boolean;
  };
  readonly correlationId?: string;
  readonly deps?: CustomerAuthFlowDependencies;
}): Promise<CustomerAuthFlowResult> {
  const correlationId = params.correlationId?.trim() || createSafeCorrelationId('rmx');
  const initOperation =
    params.mode === 'register' ? 'initFirebaseCustomerRegistration' : 'initFirebaseCustomerLogin';
  const stages: CustomerAuthStageRecord[] = [
    makeStageRecord({
      stage: 'CUSTOMER_AUTH_INITIALIZATION',
      operation: initOperation,
      status: 'attempted',
      correlationId,
    }),
  ];

  // Explicitly verify Firebase Web Auth initialization BEFORE marking CUSTOMER_AUTH_INITIALIZATION succeeded.
  const usingInjectedAuthOp =
    params.mode === 'register'
      ? Boolean(params.deps?.registerWithEmailPasswordFn)
      : Boolean(params.deps?.signInWithEmailPasswordFn);

  if (params.deps?.initializeFirebaseAuthFn || !usingInjectedAuthOp) {
    try {
      const initOutcome = params.deps?.initializeFirebaseAuthFn
        ? await params.deps.initializeFirebaseAuthFn()
        : ensureFirebaseWebAuthInitialized();
      if (!initOutcome.ok) {
        const classified = classifyCustomerAuthFailure({
          error: initOutcome.error ?? new Error(initOutcome.code),
          stage: 'CUSTOMER_AUTH_INITIALIZATION',
          operation: initOperation,
          correlationId,
          firebaseCode: initOutcome.code,
          firebaseMessageFa: initOutcome.messageFa,
        });
        stages.push(
          makeStageRecord({
            stage: 'CUSTOMER_AUTH_INITIALIZATION',
            operation: initOperation,
            status: 'failed',
            correlationId,
            error: classified,
          }),
        );
        return {
          ok: false,
          error: classified,
          firebaseUserAuthenticated: false,
          trace: {
            correlationId,
            flow: params.mode,
            stages,
            failingStage: 'CUSTOMER_AUTH_INITIALIZATION',
          },
        };
      }
    } catch (initErr) {
      const classified = classifyCustomerAuthFailure({
        error: initErr,
        stage: 'CUSTOMER_AUTH_INITIALIZATION',
        operation: initOperation,
        correlationId,
      });
      stages.push(
        makeStageRecord({
          stage: 'CUSTOMER_AUTH_INITIALIZATION',
          operation: initOperation,
          status: 'failed',
          correlationId,
          error: classified,
        }),
      );
      return {
        ok: false,
        error: classified,
        firebaseUserAuthenticated: false,
        trace: {
          correlationId,
          flow: params.mode,
          stages,
          failingStage: 'CUSTOMER_AUTH_INITIALIZATION',
        },
      };
    }

    stages.push(
      makeStageRecord({
        stage: 'CUSTOMER_AUTH_INITIALIZATION',
        operation: initOperation,
        status: 'succeeded',
        correlationId,
      }),
    );
  }

  const authStage: CustomerRegistrationStage =
    params.mode === 'register' ? 'FIREBASE_CREATE_ACCOUNT' : 'FIREBASE_SIGN_IN';
  const authOperation =
    params.mode === 'register' ? 'registerWithEmailPassword' : 'signInWithEmailPassword';

  const isInitErrorCode = (code: string | undefined): boolean =>
    code === 'FIREBASE_INIT_ERROR' ||
    code === 'auth/invalid-api-key' ||
    code === 'auth/app-not-authorized' ||
    code === 'auth/configuration-not-found';

  let firebaseAttempt: FirebaseSignInAttemptResult;
  try {
    firebaseAttempt =
      params.mode === 'register'
        ? await (params.deps?.registerWithEmailPasswordFn ?? registerWithEmailPassword)(
            params.email,
            params.password,
            params.fullName?.trim(),
          )
        : await (params.deps?.signInWithEmailPasswordFn ?? signInWithEmailPassword)(
            params.email,
            params.password,
          );
  } catch (fbErr) {
    if (!stages.some((s) => s.stage === 'CUSTOMER_AUTH_INITIALIZATION' && s.status === 'succeeded')) {
      stages.push(
        makeStageRecord({
          stage: 'CUSTOMER_AUTH_INITIALIZATION',
          operation: initOperation,
          status: 'succeeded',
          correlationId,
        }),
      );
    }
    const classified = classifyCustomerAuthFailure({
      error: fbErr,
      stage: authStage,
      operation: authOperation,
      correlationId,
    });
    stages.push(
      makeStageRecord({
        stage: authStage,
        operation: authOperation,
        status: 'failed',
        correlationId,
        error: classified,
      }),
    );
    return {
      ok: false,
      error: classified,
      firebaseUserAuthenticated: false,
      trace: {
        correlationId,
        flow: params.mode,
        stages,
        failingStage: authStage,
      },
    };
  }

  if (firebaseAttempt.status !== 'AUTHENTICATED' || !firebaseAttempt.user) {
    const failedDuringInit =
      !stages.some((s) => s.stage === 'CUSTOMER_AUTH_INITIALIZATION' && s.status === 'succeeded') &&
      isInitErrorCode(firebaseAttempt.code);
    const effectiveFailStage: CustomerRegistrationStage = failedDuringInit
      ? 'CUSTOMER_AUTH_INITIALIZATION'
      : authStage;

    if (!failedDuringInit && !stages.some((s) => s.stage === 'CUSTOMER_AUTH_INITIALIZATION' && s.status === 'succeeded')) {
      stages.push(
        makeStageRecord({
          stage: 'CUSTOMER_AUTH_INITIALIZATION',
          operation: initOperation,
          status: 'succeeded',
          correlationId,
        }),
      );
      stages.push(
        makeStageRecord({
          stage: authStage,
          operation: authOperation,
          status: 'attempted',
          correlationId,
        }),
      );
    }

    const classified = classifyCustomerAuthFailure({
      error: new Error(firebaseAttempt.code),
      stage: effectiveFailStage,
      operation: failedDuringInit ? initOperation : authOperation,
      correlationId,
      firebaseCode: firebaseAttempt.code,
      firebaseMessageFa: firebaseAttempt.messageFa,
    });
    stages.push(
      makeStageRecord({
        stage: effectiveFailStage,
        operation: failedDuringInit ? initOperation : authOperation,
        status: 'failed',
        correlationId,
        error: classified,
      }),
    );
    return {
      ok: false,
      error: classified,
      firebaseUserAuthenticated: false,
      trace: {
        correlationId,
        flow: params.mode,
        stages,
        failingStage: effectiveFailStage,
      },
    };
  }

  if (!stages.some((s) => s.stage === 'CUSTOMER_AUTH_INITIALIZATION' && s.status === 'succeeded')) {
    stages.push(
      makeStageRecord({
        stage: 'CUSTOMER_AUTH_INITIALIZATION',
        operation: initOperation,
        status: 'succeeded',
        correlationId,
      }),
    );
  }

  stages.push(
    makeStageRecord({
      stage: authStage,
      operation: authOperation,
      status: 'succeeded',
      correlationId,
    }),
  );

  return executeVerifiedPortalSessionFlow({
    flow: params.mode,
    tenantSlug: params.tenantSlug,
    firebaseUser: firebaseAttempt.user,
    email: firebaseAttempt.user.email ?? params.email,
    fullName:
      params.mode === 'register'
        ? params.fullName?.trim()
        : firebaseAttempt.user.displayName || undefined,
    phone: params.mode === 'register' ? params.phone?.trim() : undefined,
    companyName: params.mode === 'register' ? params.companyName?.trim() : undefined,
    claimToken: params.claimToken?.trim() || undefined,
    identityKey: 'firebase_email',
    applyConsents: params.mode === 'register',
    consents: params.consents,
    correlationId,
    priorStages: stages,
    deps: params.deps,
  });
}
