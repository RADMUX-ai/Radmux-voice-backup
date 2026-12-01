import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index.js";

async function withWorkerMocks({ fetchImpl, run }) {
  const originalFetch = globalThis.fetch;
  const originalLog = console.log;
  const originalError = console.error;
  const logs = [];
  globalThis.fetch = fetchImpl;
  console.log = (...args) => logs.push(args.join(" "));
  console.error = (...args) => logs.push(args.join(" "));

  try {
    await run(logs);
  } finally {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
    console.error = originalError;
  }
}

const secret = "test-worker-secret-that-is-long-enough-123";

test("webhook cron posts the bounded batch and logs only safe counters", async () => {
  await withWorkerMocks({
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://radmux-voice-backup.vercel.app/api/v1/internal/workers/webhooks");
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "error");
      assert.equal(init.cache, "no-store");
      assert.equal(init.headers["x-radmux-worker-secret"], secret);
      assert.deepEqual(JSON.parse(init.body), {
        maxDeliveries: 25,
        workerId: "cloudflare-webhook-scheduler",
      });
      return Response.json({
        ok: true,
        batch: {
          processed: 2,
          delivered: 2,
          failed: 0,
          results: [{ customerPhone: "SENSITIVE_MARKER", providerBody: "DO_NOT_LOG" }],
        },
      });
    },
    run: async (logs) => {
      await worker.scheduled({ cron: "* * * * *" }, { RADMUX_WORKER_SECRET: secret }, {});
      assert.equal(logs.length, 1);
      assert.match(logs[0], /"event":"webhook_worker_invocation"/);
      assert.match(logs[0], /"processed":2/);
      assert.match(logs[0], /"delivered":2/);
      assert.doesNotMatch(logs[0], /SENSITIVE_MARKER|DO_NOT_LOG|customerPhone|providerBody/);
      assert.doesNotMatch(logs[0], new RegExp(secret));
    },
  });
});

test("privacy cron posts the bounded deletion batch and logs only safe counters", async () => {
  await withWorkerMocks({
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://radmux-voice-backup.vercel.app/api/v1/internal/workers/privacy-deletions");
      assert.equal(init.headers["x-radmux-worker-secret"], secret);
      assert.deepEqual(JSON.parse(init.body), {
        maxJobs: 10,
        workerId: "cloudflare-privacy-scheduler",
      });
      return Response.json({
        ok: true,
        batch: {
          processed: 1,
          completed: 1,
          failed: 0,
          results: [{ customerId: "SENSITIVE_MARKER" }],
        },
      });
    },
    run: async (logs) => {
      await worker.scheduled({ cron: "*/2 * * * *" }, { RADMUX_WORKER_SECRET: secret }, {});
      assert.equal(logs.length, 1);
      assert.match(logs[0], /"event":"privacy_worker_invocation"/);
      assert.match(logs[0], /"processed":1/);
      assert.match(logs[0], /"completed":1/);
      assert.doesNotMatch(logs[0], /SENSITIVE_MARKER|customerId/);
    },
  });
});

test("missing or weak worker secret fails closed before contacting Vercel", async () => {
  await withWorkerMocks({
    fetchImpl: async () => {
      assert.fail("fetch must not run without a strong worker secret");
    },
    run: async (logs) => {
      await assert.rejects(
        worker.scheduled({ cron: "* * * * *" }, { RADMUX_WORKER_SECRET: "short" }, {}),
        /not configured/,
      );
      assert.equal(logs.length, 1);
      assert.doesNotMatch(logs[0], /short/);
    },
  });
});

test("non-success upstream response never writes its body to logs", async () => {
  await withWorkerMocks({
    fetchImpl: async () => new Response(
      JSON.stringify({ ok: false, error: "SENSITIVE_UPSTREAM_ERROR", customerId: "SENSITIVE_MARKER" }),
      { status: 503 },
    ),
    run: async (logs) => {
      await assert.rejects(
        worker.scheduled({ cron: "* * * * *" }, { RADMUX_WORKER_SECRET: secret }, {}),
        /unsuccessful response/,
      );
      assert.equal(logs.length, 1);
      assert.match(logs[0], /"status":503/);
      assert.doesNotMatch(logs[0], /SENSITIVE_UPSTREAM_ERROR|SENSITIVE_MARKER/);
    },
  });
});

test("unknown cron expression does not make an upstream request", async () => {
  await withWorkerMocks({
    fetchImpl: async () => {
      assert.fail("unknown cron expressions must not trigger a request");
    },
    run: async (logs) => {
      await worker.scheduled({ cron: "0 0 * * *" }, { RADMUX_WORKER_SECRET: secret }, {});
      assert.equal(logs.length, 1);
      assert.match(logs[0], /"event":"unknown_schedule"/);
    },
  });
});
