/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * User-Scoped Server-Side Supabase PostgREST Client Factory
 *
 * Security & Architectural Contract (`20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md` §4 & ADR-0001):
 * - Forwards the caller's verified Firebase ID Token in `Authorization: Bearer <firebaseIdToken>`
 *   so that PostgreSQL Row-Level Security (`auth.jwt()->>'sub'`) is enforced directly by Supabase!
 * - Never uses `SUPABASE_SERVICE_ROLE_KEY`.
 */

import { getServerEnv, type ServerEnvironmentMap } from '../auth/firebase-admin.ts';
import { SupabaseConfigError } from './admin-client.ts';

export interface UserScopedSupabaseConfig {
  supabaseUrl: string;
  publishableKey: string;
  firebaseIdToken: string;
}

export function createUserScopedRestHeaders(
  firebaseIdToken: string,
  overrideEnv?: ServerEnvironmentMap,
): { supabaseUrl: string; headers: Record<string, string> } {
  const env = getServerEnv(overrideEnv);
  const supabaseUrl = (env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const publishableKey = (
    env.SUPABASE_PUBLISHABLE_KEY ??
    env.VITE_SUPABASE_PUBLISHABLE_KEY ??
    ''
  ).trim();

  if (!supabaseUrl || !publishableKey) {
    throw new SupabaseConfigError(
      'User-scoped Supabase URL and publishable key are not configured.',
    );
  }

  const trimmedToken = (firebaseIdToken ?? '').trim();
  if (!trimmedToken || trimmedToken.split('.').length !== 3) {
    throw new Error('INVALID_USER_SCOPED_TOKEN: A valid 3-segment Firebase JWT is required.');
  }

  return {
    supabaseUrl,
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${trimmedToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  };
}
