import handler, {
  buildHealthPayload,
  evaluateHealthRequest,
  type NodeRequestLike,
  type NodeResponseLike,
} from './health.ts';

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function invokeHandler(method?: string): {
  statusCode: number;
  headers: Record<string, string>;
  rawBody: string;
  parsedBody: Record<string, unknown>;
} {
  const req: NodeRequestLike = { method, url: '/api/health' };
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let rawBody = '';

  const res: NodeResponseLike = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk?: string) {
      rawBody = chunk ?? '';
    },
  };

  Object.defineProperty(res, 'statusCode', {
    get() {
      return statusCode;
    },
    set(val: number) {
      statusCode = val;
    },
    enumerable: true,
  });

  handler(req, res);

  const parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
  return { statusCode, headers, rawBody, parsedBody };
}

export function runHealthSuite(): void {
  // 1. Deterministic payload check
  const fixedDate = new Date('2026-11-04T12:00:00.000Z');
  const payload = buildHealthPayload(fixedDate);
  assertCondition(payload.ok === true, 'payload.ok must be true');
  assertCondition(payload.service === 'radmux-support-os', 'service must be radmux-support-os');
  assertCondition(payload.status === 'healthy', 'status must be healthy');
  assertCondition(payload.phase === 'phase-0', 'phase must be phase-0');
  assertCondition(payload.scope === 'liveness-only', 'scope must be liveness-only');
  assertCondition(payload.version === '0.0.0', 'version must be 0.0.0');
  assertCondition(
    payload.timestamp === '2026-11-04T12:00:00.000Z',
    'timestamp must match ISO-8601 string',
  );

  // 2. GET /api/health handler contract
  const getResult = invokeHandler('GET');
  assertCondition(getResult.statusCode === 200, 'GET must return HTTP 200');
  assertCondition(
    getResult.headers['content-type']?.includes('application/json') === true,
    'GET must set application/json Content-Type',
  );
  assertCondition(
    getResult.headers['cache-control']?.includes('no-store') === true,
    'GET must set Cache-Control: no-store',
  );
  assertCondition(getResult.parsedBody.ok === true, 'GET body ok must be true');
  assertCondition(
    getResult.parsedBody.service === 'radmux-support-os',
    'GET body service must be radmux-support-os',
  );
  assertCondition(
    typeof getResult.parsedBody.timestamp === 'string' &&
      !Number.isNaN(Date.parse(getResult.parsedBody.timestamp)),
    'GET body timestamp must be valid ISO-8601',
  );

  // 3. Disallowed methods (POST, PUT, DELETE, PATCH) -> 405
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const res = invokeHandler(method);
    assertCondition(res.statusCode === 405, `${method} must return HTTP 405`);
    assertCondition(res.headers['allow'] === 'GET', `${method} must include Allow: GET header`);
    assertCondition(
      res.headers['content-type']?.includes('application/json') === true,
      `${method} must return JSON Content-Type`,
    );
    assertCondition(res.parsedBody.ok === false, `${method} body ok must be false`);
    const errorObj = res.parsedBody.error as Record<string, unknown> | undefined;
    assertCondition(
      errorObj?.code === 'METHOD_NOT_ALLOWED',
      `${method} error.code must be METHOD_NOT_ALLOWED`,
    );
  }

  // 4. Security & scope boundary checks (no env, secrets, stack traces, or fake readiness)
  const serialized = getResult.rawBody.toLowerCase();
  for (const forbiddenToken of [
    'supabase',
    'firebase',
    'gemini_api_key',
    'service_role',
    'private_key',
    'stack',
    'ready',
  ]) {
    assertCondition(
      !serialized.includes(forbiddenToken),
      `GET /api/health response must not contain "${forbiddenToken}"`,
    );
  }

  // 5. Vercel-style res.status().json() compatibility check
  let vercelStatus = 0;
  let vercelJson: unknown = null;
  const vercelRes: NodeResponseLike = {
    setHeader() {},
    status(code: number) {
      vercelStatus = code;
      return this;
    },
    json(body: unknown) {
      vercelJson = body;
    },
  };
  const outcome = evaluateHealthRequest('GET', fixedDate);
  handler({ method: 'GET' }, vercelRes);
  assertCondition(vercelStatus === 200, 'Vercel status() helper must receive 200');
  assertCondition(
    typeof vercelJson === 'object' && vercelJson !== null && (vercelJson as { ok?: boolean }).ok === outcome.body.ok,
    'Vercel json() helper must receive health payload',
  );
}

runHealthSuite();
console.log('PASS: api/health.test.ts (all 5 contract & security test groups passed)');
