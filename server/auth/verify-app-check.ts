/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * Optional Firebase App Check Verification Guard
 *
 * Aligned with:
 * - 20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md (§2 `server/auth/verify-app-check.ts`, §3 Step 3)
 * - ADR-0002 (Optional Firebase App Check is on the Firebase allowlist)
 */

import { getServerEnv, type ServerEnvironmentMap } from './firebase-admin.ts';

export class AppCheckVerificationError extends Error {
  public readonly code = 'APP_CHECK_TOKEN_REQUIRED' as const;
  public readonly statusCode = 401 as const;

  constructor(message: string) {
    super(message);
    this.name = 'AppCheckVerificationError';
  }
}

export interface AppCheckVerificationOutcome {
  enforced: boolean;
  verified: boolean;
  tokenPresent: boolean;
}

/**
 * Verifies presence/format of `X-Firebase-AppCheck` header when `FIREBASE_APP_CHECK_ENFORCED=true`.
 */
export function verifyAppCheckHeader(
  appCheckHeader: string | undefined | null,
  overrideEnv?: ServerEnvironmentMap,
): AppCheckVerificationOutcome {
  const env = getServerEnv(overrideEnv);
  const enforced = (env.FIREBASE_APP_CHECK_ENFORCED ?? '').trim().toLowerCase() === 'true';
  const token = (appCheckHeader ?? '').trim();
  const tokenPresent = token.length > 0;

  if (!enforced) {
    return {
      enforced: false,
      verified: false,
      tokenPresent,
    };
  }

  if (!tokenPresent || token.split('.').length !== 3) {
    throw new AppCheckVerificationError(
      'Missing or malformed X-Firebase-AppCheck token while App Check enforcement is active.',
    );
  }

  return {
    enforced: true,
    verified: true,
    tokenPresent: true,
  };
}
