/**
 * Shared server-side Supabase configuration validator and cache fingerprinting.
 *
 * Single source of truth used by both `server/supabase/admin-client.ts`
 * and `server/v1/domain-repository.ts` so URL validation, placeholder rejection,
 * and credential-rotation fingerprinting never diverge.
 */

import { createHash } from 'node:crypto';

export function isNonPlaceholderServerSecret(value: string | undefined): boolean {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return false;
  const upper = trimmed.toUpperCase();
  if (
    trimmed === 'MY_GEMINI_API_KEY' ||
    trimmed === 'MY_APP_URL' ||
    upper.startsWith('YOUR_') ||
    upper.startsWith('MY_') ||
    trimmed.startsWith('<') ||
    upper === 'CHANGEME' ||
    upper === 'PLACEHOLDER' ||
    upper.includes('REPLACE_WITH')
  ) {
    return false;
  }
  return true;
}

export function isValidSupabaseServerUrl(value: string | undefined): boolean {
  if (!isNonPlaceholderServerSecret(value)) return false;
  try {
    const parsed = new URL((value ?? '').trim());
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname && parsed.hostname.includes('.'));
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function hasSupabaseServerConfig(
  env: Record<string, string | undefined>,
): boolean {
  return (
    isValidSupabaseServerUrl(env.SUPABASE_URL) &&
    isNonPlaceholderServerSecret(env.SUPABASE_SERVICE_ROLE_KEY)
  );
}

/**
 * Computes a one-way SHA-256 fingerprint for in-process repository instance caching.
 * Changes immediately when either SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY rotates
 * (even when the rotated key has the exact same string length).
 * Strictly internal — never logged or exposed in API responses.
 */
export function computeSupabaseRepoCacheFingerprint(
  supabaseUrl: string,
  serviceRoleKey: string,
): string {
  const normalizedUrl = supabaseUrl.trim().replace(/\/+$/, '');
  const normalizedKey = serviceRoleKey.trim();
  return createHash('sha256')
    .update(normalizedUrl)
    .update('\0')
    .update(normalizedKey)
    .digest('hex');
}
