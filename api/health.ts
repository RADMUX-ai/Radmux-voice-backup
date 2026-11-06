/**
 * RADMUX AI Support & Sales OS — Phase 0 Minimal Liveness Function
 * Route: GET /api/health
 * Runtime: Stateless Vercel Node.js Serverless Function
 *
 * Security & Scope Contract (Phase 0):
 * - Process/function liveness check ONLY (does NOT connect to Firebase, Supabase, or Gemini).
 * - Never reads or exposes environment variables, secrets, project IDs, or stack traces.
 * - Returns HTTP 200 JSON on GET and HTTP 405 JSON with Allow: GET on all other methods.
 */

export interface HealthSuccessPayload {
  ok: true;
  service: 'radmux-support-os';
  status: 'healthy';
  phase: 'phase-0';
  scope: 'liveness-only';
  version: '0.0.0';
  timestamp: string;
}

export interface HealthErrorPayload {
  ok: false;
  service: 'radmux-support-os';
  phase: 'phase-0';
  error: {
    code: 'METHOD_NOT_ALLOWED';
    message: string;
  };
  timestamp: string;
}

export type HealthPayload = HealthSuccessPayload | HealthErrorPayload;

export interface HealthHttpOutcome {
  statusCode: 200 | 405;
  headers: Record<string, string>;
  body: HealthPayload;
}

export interface NodeRequestLike {
  method?: string;
  url?: string;
}

export interface NodeResponseLike {
  statusCode?: number;
  setHeader?: (name: string, value: string) => void;
  end?: (chunk?: string) => void;
  status?: (code: number) => NodeResponseLike;
  json?: (body: unknown) => void;
}

const BASE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
  'X-Content-Type-Options': 'nosniff',
});

export function buildHealthPayload(now: Date = new Date()): HealthSuccessPayload {
  return {
    ok: true,
    service: 'radmux-support-os',
    status: 'healthy',
    phase: 'phase-0',
    scope: 'liveness-only',
    version: '0.0.0',
    timestamp: now.toISOString(),
  };
}

export function evaluateHealthRequest(
  method: string | undefined,
  now: Date = new Date(),
): HealthHttpOutcome {
  const normalizedMethod = (method ?? 'GET').toUpperCase().trim();

  if (normalizedMethod === 'GET') {
    return {
      statusCode: 200,
      headers: { ...BASE_HEADERS },
      body: buildHealthPayload(now),
    };
  }

  return {
    statusCode: 405,
    headers: {
      ...BASE_HEADERS,
      Allow: 'GET',
    },
    body: {
      ok: false,
      service: 'radmux-support-os',
      phase: 'phase-0',
      error: {
        code: 'METHOD_NOT_ALLOWED',
        message: 'Only GET is supported on /api/health.',
      },
      timestamp: now.toISOString(),
    },
  };
}

/**
 * Default Vercel Node.js Serverless Function handler `(req, res)`.
 */
export default function handler(req: NodeRequestLike, res: NodeResponseLike): void {
  const outcome = evaluateHealthRequest(req?.method);

  if (typeof res.setHeader === 'function') {
    for (const [headerName, headerValue] of Object.entries(outcome.headers)) {
      res.setHeader(headerName, headerValue);
    }
  }

  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const statusTarget = res.status(outcome.statusCode);
    if (typeof statusTarget?.json === 'function') {
      statusTarget.json(outcome.body);
    } else {
      res.json(outcome.body);
    }
    return;
  }

  res.statusCode = outcome.statusCode;
  if (typeof res.end === 'function') {
    res.end(JSON.stringify(outcome.body));
  }
}
