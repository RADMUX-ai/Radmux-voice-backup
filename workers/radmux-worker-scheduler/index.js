const UPSTREAM_ORIGIN = "https://radmux-voice-backup.vercel.app";
const MIN_WORKER_SECRET_LENGTH = 32;
const REQUEST_TIMEOUT_MS = 45_000;

const SCHEDULES = {
  "* * * * *": {
    event: "webhook_worker_invocation",
    path: "/api/v1/internal/workers/webhooks",
    payload: { maxDeliveries: 25, workerId: "cloudflare-webhook-scheduler" },
    completedCounter: "delivered",
  },
  "*/2 * * * *": {
    event: "privacy_worker_invocation",
    path: "/api/v1/internal/workers/privacy-deletions",
    payload: { maxJobs: 10, workerId: "cloudflare-privacy-scheduler" },
    completedCounter: "completed",
  },
};

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function logSafe(entry, isError = false) {
  const serialized = JSON.stringify(entry);
  if (isError) console.error(serialized);
  else console.log(serialized);
}

const SAFE_FETCH_ERROR_NAMES = new Set(["TypeError", "AbortError", "TimeoutError", "Error"]);
const SAFE_FETCH_CAUSE_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

function safeFetchFailure(error) {
  const rawName = error && typeof error === 'object' && typeof error.name === 'string'
    ? error.name
    : '';
  const rawCode = error && typeof error === 'object' && error.cause &&
    typeof error.cause === 'object' && typeof error.cause.code === 'string'
    ? error.cause.code
    : '';
  return {
    name: SAFE_FETCH_ERROR_NAMES.has(rawName) ? rawName : 'UnknownError',
    ...(SAFE_FETCH_CAUSE_CODES.has(rawCode) ? { code: rawCode } : {}),
  };
}

export default {
  async scheduled(controller, env) {
    const cron = typeof controller?.cron === "string" ? controller.cron : "";
    const schedule = SCHEDULES[cron];

    if (!schedule) {
      logSafe({ event: "unknown_schedule", cron: cron.slice(0, 64) }, true);
      return;
    }

    const secret = env?.RADMUX_WORKER_SECRET;
    if (typeof secret !== "string" || secret.length < MIN_WORKER_SECRET_LENGTH) {
      logSafe({
        event: "scheduler_configuration_error",
        task: schedule.event,
        reason: "worker_secret_missing_or_too_weak",
      }, true);
      throw new Error("RADMUX scheduler is not configured");
    }

    const startedAt = Date.now();
    let response;

    try {
      response = await fetch(UPSTREAM_ORIGIN + schedule.path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-radmux-worker-secret": secret,
        },
        body: JSON.stringify(schedule.payload),
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      logSafe({
        event: schedule.event,
        ok: false,
        reason: "upstream_request_failed",
        ...safeFetchFailure(error),
        durationMs: Date.now() - startedAt,
      }, true);
      throw new Error("RADMUX scheduler upstream request failed");
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      let redirectHost;
      try {
        redirectHost = location ? new URL(location, UPSTREAM_ORIGIN).hostname : undefined;
      } catch {
        redirectHost = undefined;
      }
      logSafe({
        event: schedule.event,
        ok: false,
        reason: "unexpected_upstream_redirect",
        status: response.status,
        ...(redirectHost ? { redirectHost } : {}),
        durationMs: Date.now() - startedAt,
      }, true);
      throw new Error("RADMUX scheduler upstream returned an unexpected redirect");
    }

    let responseData;
    try {
      responseData = await response.json();
    } catch {
      logSafe({
        event: schedule.event,
        ok: false,
        status: response.status,
        reason: "invalid_upstream_json",
        durationMs: Date.now() - startedAt,
      }, true);
      throw new Error("RADMUX scheduler received an invalid upstream response");
    }

    const batch = responseData && typeof responseData === "object" &&
      responseData.batch && typeof responseData.batch === "object"
      ? responseData.batch
      : {};

    const result = {
      event: schedule.event,
      ok: response.ok && responseData?.ok === true,
      status: response.status,
      durationMs: Date.now() - startedAt,
      processed: safeCount(batch.processed),
      [schedule.completedCounter]: safeCount(batch[schedule.completedCounter]),
      failed: safeCount(batch.failed),
    };

    // Never log upstream response bodies, result arrays, customer identifiers,
    // error payloads, or credentials. Only allow-listed counters are retained.
    logSafe(result, !result.ok);

    if (!result.ok) {
      throw new Error("RADMUX scheduler upstream returned an unsuccessful response");
    }
  },
};
