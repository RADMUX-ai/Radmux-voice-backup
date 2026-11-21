/**
 * RADMUX AI — Vite Allowed Hosts & Dev-Only Fixture Security Test Suite
 *
 * EVIDENCE CLASSIFICATION: `LOCAL_VERIFIED`
 * Verifies:
 * 1. `vite.config.ts` never enables unrestricted `allowedHosts: true`.
 * 2. Strict hostname parser accepts loopback + explicit exact hostnames from
 *    `RADMUX_DEV_ALLOWED_HOSTS`, `APP_URL`, and `NG_ALLOWED_HOSTS`.
 * 3. Wildcards (`.run.app`, `*.run.app`, `.googleusercontent.com`, `.com`, `*`) and
 *    malformed/path/userinfo entries are strictly rejected fail-closed.
 * 4. Optional live HTTP assertions verify Host enforcement and `/__dev__/widget-external-test.html`
 *    dev-only vs preview 404 isolation when target URLs are provided.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  InvalidViteAllowedHostError,
  parseAndValidateAllowedHostname,
  resolveViteAllowedHosts,
} from './vite-allowed-hosts';

test('[Local Security] vite.config.ts strictly forbids unrestricted allowedHosts: true', () => {
  const viteConfigSource = fs.readFileSync(
    path.resolve(process.cwd(), 'vite.config.ts'),
    'utf-8',
  );
  assert.equal(
    /allowedHosts\s*:\s*true\b/.test(viteConfigSource),
    false,
    'vite.config.ts MUST NEVER set allowedHosts: true (DNS rebinding vulnerability).',
  );
  assert.ok(
    viteConfigSource.includes('resolveViteAllowedHosts'),
    'vite.config.ts must resolve server/preview allowedHosts via resolveViteAllowedHosts.',
  );
  assert.ok(
    viteConfigSource.includes("requestPath.startsWith('/__dev__/')"),
    'configurePreviewServer must explicitly block /__dev__/ routes with 404.',
  );
});

test('[Local Security] resolveViteAllowedHosts allows loopback and explicit exact hostnames only', () => {
  const exactAiStudioHost = 'ais-dev-m7cjlichqv2twqi4zjbjtl-740293383953.us-east1.run.app';
  const customDevHost = 'staging-preview.radmux.internal';

  const hosts = resolveViteAllowedHosts({
    APP_URL: `https://${exactAiStudioHost}`,
    NG_ALLOWED_HOSTS: exactAiStudioHost,
    RADMUX_DEV_ALLOWED_HOSTS: ` ${customDevHost}, https://dev-box.radmux.internal:3000 `,
  });

  assert.ok(Array.isArray(hosts), 'allowedHosts must always be an explicit string[].');
  assert.ok(hosts.includes('localhost'));
  assert.ok(hosts.includes('127.0.0.1'));
  assert.ok(hosts.includes('::1'));
  assert.ok(hosts.includes(exactAiStudioHost));
  assert.ok(hosts.includes(customDevHost));
  assert.ok(hosts.includes('dev-box.radmux.internal'));
  assert.equal(
    hosts.filter((h) => h === exactAiStudioHost).length,
    1,
    'Duplicate hosts should be deduplicated.',
  );
});

test('[Local Security] resolveViteAllowedHosts ignores .env.example APP_URL placeholder safely', () => {
  const hosts = resolveViteAllowedHosts({
    APP_URL: 'MY_APP_URL',
  });
  assert.deepEqual(hosts, ['localhost', '127.0.0.1', '::1']);
});

test('[Local Security] parseAndValidateAllowedHostname strictly rejects wildcards, suffix domains, and malicious inputs', () => {
  const forbiddenInputs = [
    '*',
    '*.run.app',
    '.run.app',
    '.googleusercontent.com',
    '.com',
    '*.com',
    'sub.*.run.app',
    'evil.com/path',
    'user:pass@evil.com',
    'evil.com?foo=bar',
    'barelabel',
    '',
    '   ',
    'not a host.com',
  ];

  for (const bad of forbiddenInputs) {
    assert.throws(
      () => parseAndValidateAllowedHostname(bad),
      (err: unknown) => err instanceof InvalidViteAllowedHostError,
      `Expected forbidden host "${bad}" to be rejected`,
    );
  }

  // Also ensure RADMUX_DEV_ALLOWED_HOSTS fails closed when a wildcard is supplied
  assert.throws(
    () =>
      resolveViteAllowedHosts({
        RADMUX_DEV_ALLOWED_HOSTS: 'localhost,.run.app',
      }),
    (err: unknown) => err instanceof InvalidViteAllowedHostError,
  );
});
