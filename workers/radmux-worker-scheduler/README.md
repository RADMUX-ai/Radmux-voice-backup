# RADMUX Worker Scheduler

Canonical, version-controlled source for the Cloudflare Cron Worker `radmux-worker-scheduler`.

## Contract

- `* * * * *` dispatches a maximum of 25 webhook outbox deliveries.
- `*/2 * * * *` processes a maximum of 10 privacy-deletion jobs.
- Both calls target the internal Vercel Worker endpoints over HTTPS.
- The Worker requires `RADMUX_WORKER_SECRET` (minimum 32 characters) as a Cloudflare secret binding.
- No public `fetch` handler is exported; this Worker is Cron-triggered only.
- Logs are allow-listed: event name, HTTP status, elapsed milliseconds, processed/delivered/completed/failed counters. Response bodies, result arrays, customer identifiers and credentials must never be logged.

## Local verification

From the repository root:

```sh
bun test workers/radmux-worker-scheduler/index.test.js
```

## Deployment

Deploy only from a reviewed commit and after the Worker test suite passes. Set the secret in Cloudflare's secret store (never in `wrangler.toml`, GitHub, or this repository), then deploy with Wrangler using this configuration file. Preserve the existing production secret binding and verify the schedules and recent invocation telemetry after deployment.

```sh
wrangler secret put RADMUX_WORKER_SECRET --config workers/radmux-worker-scheduler/wrangler.toml
wrangler deploy --config workers/radmux-worker-scheduler/wrangler.toml
```

Do not create synthetic privacy-deletion jobs in Production. Validate dispatch, lease/retry, and deletion using synthetic data in an isolated environment.
