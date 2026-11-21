/**
 * RADMUX AI — Strict Vite Dev/Preview Host Allowlist Resolver
 *
 * Security rationale:
 * - Never sets `allowedHosts: true` (prevents DNS rebinding exposure on dev/preview servers).
 * - Never accepts wildcard entries (`*`, `.run.app`, `.googleusercontent.com`, `.com`, etc.).
 * - Always permits loopback (`localhost`, `127.0.0.1`, `::1`).
 * - Accepts explicitly configured exact hostnames from `RADMUX_DEV_ALLOWED_HOSTS` plus the
 *   single exact runtime preview hostname injected by Google AI Studio (`APP_URL`, `NG_ALLOWED_HOSTS`).
 */

export type EnvRecord = Readonly<Record<string, string | undefined>>;

const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1'];

const EXACT_HOSTNAME_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const IPV4_REGEX =
  /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

export class InvalidViteAllowedHostError extends Error {
  public readonly code = 'INVALID_VITE_ALLOWED_HOST' as const;
  public readonly rawValue: string;

  constructor(rawValue: string, reason: string) {
    super(`INVALID_VITE_ALLOWED_HOST ("${rawValue}"): ${reason}`);
    this.name = 'InvalidViteAllowedHostError';
    this.rawValue = rawValue;
  }
}

/**
 * Parses and strictly validates a single exact hostname or http(s) URL.
 * Rejects wildcards, leading-dot suffix rules (e.g. `.run.app`, `.com`), paths,
 * credentials, spaces, and bare TLDs.
 */
export function parseAndValidateAllowedHostname(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new InvalidViteAllowedHostError(rawInput, 'Hostname entry must not be empty.');
  }
  if (/\s/.test(trimmed)) {
    throw new InvalidViteAllowedHostError(rawInput, 'Hostname must not contain whitespace.');
  }
  if (trimmed === '*' || trimmed.includes('*')) {
    throw new InvalidViteAllowedHostError(
      rawInput,
      'Wildcard hostnames are strictly forbidden in Vite allowedHosts.',
    );
  }
  if (trimmed.startsWith('.')) {
    throw new InvalidViteAllowedHostError(
      rawInput,
      'Leading-dot suffix wildcards (e.g. ".run.app", ".com") are strictly forbidden.',
    );
  }

  let candidate = trimmed;

  if (/^https?:\/\//i.test(trimmed)) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trimmed);
    } catch {
      throw new InvalidViteAllowedHostError(rawInput, 'Invalid URL format.');
    }
    if (parsedUrl.username || parsedUrl.password) {
      throw new InvalidViteAllowedHostError(rawInput, 'Credentials are not permitted in host URLs.');
    }
    candidate = parsedUrl.hostname;
  } else {
    if (trimmed.includes('/') || trimmed.includes('?') || trimmed.includes('#') || trimmed.includes('@')) {
      throw new InvalidViteAllowedHostError(
        rawInput,
        'Raw hostname must not contain path, query, fragment, or userinfo characters.',
      );
    }
    // Strip explicit :port only for non-IPv6 host:port or bracketed [::1]:port
    if (trimmed.startsWith('[')) {
      const bracketMatch = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(trimmed);
      if (!bracketMatch) {
        throw new InvalidViteAllowedHostError(rawInput, 'Invalid bracketed IPv6 host syntax.');
      }
      candidate = bracketMatch[1];
    } else if (trimmed.includes(':')) {
      const parts = trimmed.split(':');
      if (parts.length === 2 && /^\d{1,5}$/.test(parts[1])) {
        candidate = parts[0];
      } else if (trimmed === '::1') {
        candidate = '::1';
      } else {
        throw new InvalidViteAllowedHostError(rawInput, 'Invalid host:port syntax.');
      }
    }
  }

  const normalized = candidate.toLowerCase().replace(/\.$/, '');
  if (!normalized || normalized.startsWith('.') || normalized.includes('*')) {
    throw new InvalidViteAllowedHostError(
      rawInput,
      'Normalized hostname is empty or contains forbidden wildcard characters.',
    );
  }

  if (normalized === 'localhost' || normalized === '::1' || IPV4_REGEX.test(normalized)) {
    return normalized;
  }

  if (normalized.length > 253 || !EXACT_HOSTNAME_REGEX.test(normalized)) {
    throw new InvalidViteAllowedHostError(
      rawInput,
      'Must be an exact fully-qualified DNS hostname (e.g. "preview-id.us-east1.run.app") or loopback.',
    );
  }

  return normalized;
}

function splitHostList(rawValue: string | undefined): string[] {
  if (!rawValue) return [];
  return rawValue
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/**
 * Resolves the strict explicit `string[]` hostname allowlist for Vite `server.allowedHosts`
 * and `preview.allowedHosts`.
 *
 * Sources (all validated with zero wildcards):
 * 1. Mandatory loopback entries (`localhost`, `127.0.0.1`, `::1`).
 * 2. Explicit development override: `RADMUX_DEV_ALLOWED_HOSTS` (comma-separated exact hosts).
 * 3. Platform-injected runtime preview host: `APP_URL` and `NG_ALLOWED_HOSTS` (exact hosts only;
 *    placeholder values such as `"MY_APP_URL"` are ignored).
 */
export function resolveViteAllowedHosts(env: EnvRecord = process.env): string[] {
  const allowed = new Set<string>(LOOPBACK_HOSTS);

  // 1. Explicit developer-configured allowlist (fail-closed on any wildcard/invalid entry)
  for (const rawEntry of splitHostList(env.RADMUX_DEV_ALLOWED_HOSTS)) {
    allowed.add(parseAndValidateAllowedHostname(rawEntry));
  }

  // 2. Exact runtime preview hostname from platform-injected APP_URL (ignore .env.example placeholder)
  const appUrl = (env.APP_URL ?? '').trim();
  if (appUrl && appUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(appUrl)) {
    allowed.add(parseAndValidateAllowedHostname(appUrl));
  }

  // 3. Exact runtime preview hostname(s) injected by Cloud Run / AI Studio reverse proxy
  for (const rawEntry of splitHostList(env.NG_ALLOWED_HOSTS)) {
    allowed.add(parseAndValidateAllowedHostname(rawEntry));
  }

  return Array.from(allowed);
}
