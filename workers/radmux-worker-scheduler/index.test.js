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
      assert.equal(init.redirect, "manual");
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

test("fetch failures expose only a safe error name and allow-listed cause code", async () => {
  const privateMessage = "SENSITIVE_URL_AND_SECRET_MUST_NOT_LEAK";
  await withWorkerMocks({
    fetchImpl: async () => {
      const error = new TypeError(privateMessage);
      error.cause = { code: "ENOTFOUND", secret: "PRIVATE_SECRET_MARKER" };
      throw error;
    },
    run: async (logs) => {
      await assert.rejects(
        worker.scheduled({ cron: "* * * * *" }, { RADMUX_WORKER_SECRET: secret }, {}),
        /upstream request failed/,
      );
      assert.equal(logs.length, 1);
      assert.match(logs[0], /"reason":"upstream_request_failed"/);
      assert.match(logs[0], /"name":"TypeError"/);
      assert.match(logs[0], /"code":"ENOTFOUND"/);
      assert.doesNotMatch(logs[0], /SENSITIVE_URL_AND_SECRET|PRIVATE_SECRET_MARKER|PRIVATE_SECRET/);
      assert.doesNotMatch(logs[0], new RegExp(secret));
    },
  });
});

test("upstream redirects are diagnosed without following or forwarding the worker secret", async () => {
  let called = 0;
  await withWorkerMocks({
    fetchImpl: async (url, init) => {
      called += 1;
      assert.equal(url, "https://radmux-voice-backup.vercel.app/api/v1/internal/workers/webhooks");
      assert.equal(init.redirect, "manual");
      assert.equal(init.headers["x-radmux-worker-secret"], secret);
      return new Response(null, {
        status: 308,
        headers: { location: "https://radmux-voice-backup-canonical.example/api/v1/internal/workers/webhooks" },
      });
    },
    run: async (logs) => {
      await assert.rejects(
        worker.scheduled({ cron: "* * * * *" }, { RADMUX_WORKER_SECRET: secret }, {}),
        /unexpected redirect/,
      );
      assert.equal(called, 1, "redirect must never be followed");
      assert.equal(logs.length, 1);
      assert.match(logs[0], /"reason":"unexpected_upstream_redirect"/);
      assert.match(logs[0], /"status":308/);
      assert.match(logs[0], /"redirectHost":"radmux-voice-backup-canonical[.]example"/);
      assert.doesNotMatch(logs[0], /api\/v1|SENSITIVE|secret/);
      assert.doesNotMatch(logs[0], new RegExp(secret));
    },
  });
});
