import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import {
  scanBundleDirectory,
  scanBundleText,
} from '../../scripts/scan-browser-bundle-secrets.mjs';

test('1. Scanner accepts harmless client-side redaction regex identifiers while auditing them', () => {
  const safeBundle = `
    var isNewApiKey = (key) => key.startsWith("sb_publishable_") || key.startsWith("sb_secret_");
    var RAW_INTERNAL_LEAK_PATTERN = /SUPABASE_SERVICE_ROLE_KEY|FIREBASE_PRIVATE_KEY|GEMINI_API_KEY|RADMUX_WORKER_SECRET|BEGIN PRIVATE KEY|The string did not match the expected pattern|<!doctype|<html/i;
    var check = (text) => text.includes("SUPABASE_SERVICE_ROLE_KEY");
  `;
  const result = scanBundleText(safeBundle, 'safe-redaction.js');
  assert.equal(result.ok, true);
  assert.equal(result.findings.length, 0);
  assert.ok(result.allowlistedIdentifiers.length >= 4);
});

test('2. Intentional negative test in isolated tmpdir: rejects synthetic fake PEM private key block', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radmux-secret-scan-pem-'));
  try {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
    const generatedPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const fakePem = `const leaked = ${JSON.stringify(generatedPem)};`;
    fs.writeFileSync(path.join(tmpDir, 'leaked-pem.js'), fakePem, 'utf8');

    const result = scanBundleDirectory(tmpDir);
    assert.equal(result.ok, false);
    assert.ok(result.findings.some((f: { ruleId: string }) => f.ruleId === 'PEM_PRIVATE_KEY_BLOCK'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('3. Intentional negative test in isolated tmpdir: rejects synthetic fake Supabase sb_secret_* key value', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radmux-secret-scan-sb-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'leaked-sb.js'),
      'const key = "sb_secret_syntheticTestValueDoNotShip987654";',
      'utf8',
    );
    const result = scanBundleDirectory(tmpDir);
    assert.equal(result.ok, false);
    assert.ok(
      result.findings.some((f: { ruleId: string }) => f.ruleId === 'SUPABASE_SECRET_KEY_VALUE'),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('4. Intentional negative test: rejects env-value injection and embedded service_role JWT', () => {
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payloadB64 = Buffer.from(
    JSON.stringify({ iss: 'supabase', role: 'service_role', exp: 4102444800 }),
  ).toString('base64url');
  const fakeJwt = `${headerB64}.${payloadB64}.syntheticSignatureSegment12345`;

  const injectedEnvResult = scanBundleText(
    'const cfg = { SUPABASE_SERVICE_ROLE_KEY: "real-looking-injected-secret-123456" };',
    'leaked-env.js',
  );
  assert.equal(injectedEnvResult.ok, false);
  assert.ok(
    injectedEnvResult.findings.some(
      (f: { ruleId: string }) => f.ruleId === 'SECRET_ENV_VALUE_ASSIGNMENT',
    ),
  );

  const jwtResult = scanBundleText(`const bearer = "${fakeJwt}";`, 'leaked-jwt.js');
  assert.equal(jwtResult.ok, false);
  assert.ok(
    jwtResult.findings.some((f: { ruleId: string }) => f.ruleId === 'SUPABASE_SERVICE_ROLE_JWT'),
  );
});

test('5. Rejects server-only secret identifier used outside a safe redaction regex/guard', () => {
  const suspicious = scanBundleText(
    'window.__DEBUG_ENV__ = process.env.SUPABASE_SERVICE_ROLE_KEY;',
    'suspicious.js',
  );
  assert.equal(suspicious.ok, false);
  assert.ok(
    suspicious.findings.some(
      (f: { ruleId: string }) => f.ruleId === 'UNEXPECTED_SERVER_SECRET_IDENTIFIER',
    ),
  );
});
