#!/usr/bin/env node
/**
 * RADMUX AI — Structured Browser Bundle Secret & Server-Boundary Scanner
 *
 * Distinguishes:
 *   A. Actual secret material & accidental env-value injection (ALWAYS REJECTED):
 *      - PEM private key blocks (`-----BEGIN ... PRIVATE KEY-----`)
 *      - Real Supabase secret keys (`sb_secret_<8+ chars>`)
 *      - Service-account JSON `"private_key"` values
 *      - Embedded JWTs carrying `"role":"service_role"`
 *      - Direct secret env-var value assignments (`SUPABASE_SERVICE_ROLE_KEY="..."`, etc.)
 *   B. Harmless client-side redaction identifiers (ALLOWLISTED ONLY IN SAFE CONTEXTS):
 *      - Redaction regexes (e.g. `RAW_INTERNAL_LEAK_PATTERN = /SUPABASE_SERVICE_ROLE_KEY|FIREBASE_PRIVATE_KEY|.../i`)
 *      - Client-side guard prefix checks (e.g. `startsWith("sb_secret_")`)
 *      - Client-side UI leak-detection assertions (`includes("SUPABASE_SERVICE_ROLE_KEY")`)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCANNABLE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.html', '.css', '.json']);

const SERVER_SECRET_ENV_NAMES = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'FIREBASE_PRIVATE_KEY',
  'GEMINI_API_KEY',
  'RADMUX_WORKER_SECRET',
  'RADMUX_WEBHOOK_ENCRYPTION_KEY',
  'RADMUX_FIRST_OWNER_PROVISIONING_SECRET',
  'RADMUX_SESSION_ENCRYPTION_KEY',
];

const ALWAYS_FORBIDDEN_RULES = [
  {
    id: 'PEM_PRIVATE_KEY_BLOCK',
    description: 'PEM-encoded private key block detected in browser output',
    regex: /-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY-----/g,
  },
  {
    id: 'SUPABASE_SECRET_KEY_VALUE',
    description: 'Actual Supabase sb_secret_* key value detected in browser output',
    regex: /\bsb_secret_[A-Za-z0-9_-]{8,}\b/g,
  },
  {
    id: 'SERVICE_ACCOUNT_PRIVATE_KEY_JSON',
    description: 'Service-account private_key field detected in browser output',
    regex: /["']private_key["']\s*:\s*["'][^"']{16,}["']/g,
  },
  {
    id: 'SECRET_ENV_VALUE_ASSIGNMENT',
    description: 'Server-only secret environment variable appears to have an injected value',
    regex: new RegExp(
      `\\b(?:${SERVER_SECRET_ENV_NAMES.join('|')})\\b\\s*(?:=|:)\\s*["'\`](?!\\s*["'\`])[^"'\`\\r\\n]{8,}["'\`]`,
      'g',
    ),
  },
  {
    id: 'GEMINI_KEY_LITERAL_ASSIGNMENT',
    description: 'Gemini API key literal detected alongside server key identifier',
    regex: /GEMINI_API_KEY[^;\n]{0,40}AIza[0-9A-Za-z_-]{20,}/g,
  },
];

const ENV_NAME_REGEX = new RegExp(`\\b(${SERVER_SECRET_ENV_NAMES.join('|')})\\b`, 'g');

const JWT_CANDIDATE_REGEX = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;

function decodeBase64UrlToUtf8(segment) {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

function isServiceRoleJwt(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const payload = JSON.parse(decodeBase64UrlToUtf8(parts[1]));
    return payload && typeof payload === 'object' && payload.role === 'service_role';
  } catch {
    return false;
  }
}

/**
 * Checks whether an occurrence of a server-only env var name at `matchIndex`
 * sits inside an explicitly safe client-side redaction regex or leak-guard check
 * (with zero secret value material nearby).
 */
function isSafeRedactionIdentifierContext(content, matchIndex, matchedName) {
  const windowStart = Math.max(0, matchIndex - 160);
  const windowEnd = Math.min(content.length, matchIndex + matchedName.length + 180);
  const slice = content.slice(windowStart, windowEnd);

  // Never allowlist if actual secret material or a key-value assignment appears in the same window
  if (/-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY-----/.test(slice)) return false;
  if (/\bsb_secret_[A-Za-z0-9_-]{8,}\b/.test(slice)) return false;
  if (/\bAIza[0-9A-Za-z_-]{20,}\b/.test(slice)) return false;
  if (new RegExp(`\\b${matchedName}\\b\\s*(?:=|:)\\s*["'\`][^"'\`\\r\\n]{6,}["'\`]`).test(slice)) {
    return false;
  }

  // Allowlist Pattern 1: Redaction regex literal containing `|` alternation of secret env var names
  // e.g. `/SUPABASE_SERVICE_ROLE_KEY|FIREBASE_PRIVATE_KEY|GEMINI_API_KEY|RADMUX_WORKER_SECRET|.../i`
  const regexLiteralPattern = new RegExp(
    `\\/[^\\r\\n/]{0,240}\\b${matchedName}\\b[^\\r\\n/]{0,240}\\/[gimsuy]*`,
  );
  if (regexLiteralPattern.test(slice) && slice.includes('|')) {
    return true;
  }

  // Allowlist Pattern 2: Explicit `new RegExp("...SUPABASE_SERVICE_ROLE_KEY|...")`
  const newRegExpPattern = new RegExp(
    `new\\s+RegExp\\(\\s*["'\`][^"'\`\\r\\n]{0,240}\\b${matchedName}\\b[^"'\`\\r\\n]{0,240}["'\`]`,
  );
  if (newRegExpPattern.test(slice) && slice.includes('|')) {
    return true;
  }

  // Allowlist Pattern 3: Explicit `.includes("SUPABASE_SERVICE_ROLE_KEY")` / guard check
  const guardIncludesPattern = new RegExp(
    `(?:includes|indexOf|startsWith|endsWith)\\(\\s*["'\`]${matchedName}["'\`]\\s*\\)`,
  );
  if (guardIncludesPattern.test(slice)) {
    return true;
  }

  return false;
}

function getLineNumber(content, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

export function scanBundleText(content, fileLabel = '<memory>') {
  const findings = [];
  const allowlistedIdentifiers = [];

  // 1. Always-forbidden real secret material rules
  for (const rule of ALWAYS_FORBIDDEN_RULES) {
    rule.regex.lastIndex = 0;
    let match;
    while ((match = rule.regex.exec(content)) !== null) {
      findings.push({
        file: fileLabel,
        line: getLineNumber(content, match.index),
        ruleId: rule.id,
        description: rule.description,
      });
    }
  }

  // 2. Embedded Supabase service_role JWT detection
  JWT_CANDIDATE_REGEX.lastIndex = 0;
  let jwtMatch;
  while ((jwtMatch = JWT_CANDIDATE_REGEX.exec(content)) !== null) {
    if (isServiceRoleJwt(jwtMatch[0])) {
      findings.push({
        file: fileLabel,
        line: getLineNumber(content, jwtMatch.index),
        ruleId: 'SUPABASE_SERVICE_ROLE_JWT',
        description: 'Embedded JWT with role=service_role detected in browser output',
      });
    }
  }

  // 3. Server-only env var names: reject unless strictly inside a verified safe redaction context
  ENV_NAME_REGEX.lastIndex = 0;
  let envMatch;
  while ((envMatch = ENV_NAME_REGEX.exec(content)) !== null) {
    const matchedName = envMatch[1];
    const line = getLineNumber(content, envMatch.index);
    if (isSafeRedactionIdentifierContext(content, envMatch.index, matchedName)) {
      allowlistedIdentifiers.push({
        file: fileLabel,
        line,
        identifier: matchedName,
        reason: 'SAFE_REDACTION_IDENTIFIER_CONTEXT',
      });
    } else {
      findings.push({
        file: fileLabel,
        line,
        ruleId: 'UNEXPECTED_SERVER_SECRET_IDENTIFIER',
        description: `Server-only secret identifier "${matchedName}" found outside a safe redaction regex/guard`,
      });
    }
  }

  return {
    ok: findings.length === 0,
    findings,
    allowlistedIdentifiers,
  };
}

function collectFilesRecursively(dirPath, acc = []) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursively(fullPath, acc);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SCANNABLE_EXTENSIONS.has(ext)) {
        acc.push(fullPath);
      }
    }
  }
  return acc;
}

export function scanBundleDirectory(targetDir) {
  const resolvedDir = path.resolve(targetDir);
  if (!fs.existsSync(resolvedDir)) {
    throw new Error(`SCAN_TARGET_NOT_FOUND: ${resolvedDir}`);
  }

  const stat = fs.statSync(resolvedDir);
  const files = stat.isFile() ? [resolvedDir] : collectFilesRecursively(resolvedDir);
  const allFindings = [];
  const allAllowlisted = [];

  for (const filePath of files) {
    const text = fs.readFileSync(filePath, 'utf8');
    const relLabel = path.relative(process.cwd(), filePath) || filePath;
    const res = scanBundleText(text, relLabel);
    allFindings.push(...res.findings);
    allAllowlisted.push(...res.allowlistedIdentifiers);
  }

  return {
    ok: allFindings.length === 0,
    scannedFileCount: files.length,
    findings: allFindings,
    allowlistedIdentifiers: allAllowlisted,
  };
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const targetArg = process.argv[2] || 'dist/assets';
  try {
    const report = scanBundleDirectory(targetArg);
    if (!report.ok) {
      console.error(
        `[radmux-secret-scan] FAILED: ${report.findings.length} finding(s) across ${report.scannedFileCount} file(s) in ${targetArg}:`,
      );
      for (const f of report.findings) {
        console.error(`  - [${f.ruleId}] ${f.file}:${f.line} — ${f.description}`);
      }
      process.exit(1);
    }
    console.log(
      `[radmux-secret-scan] PASSED: ${report.scannedFileCount} file(s) scanned in ${targetArg}; 0 secret leaks (${report.allowlistedIdentifiers.length} verified safe redaction identifier occurrence(s)).`,
    );
  } catch (err) {
    console.error(`[radmux-secret-scan] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
