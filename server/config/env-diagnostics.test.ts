import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateEnvironmentDiagnostics } from './env-diagnostics.ts';

test('production diagnostics report the Gemini Embedding 2 model pinned by the RAG pipeline', () => {
  const report = evaluateEnvironmentDiagnostics({ NODE_ENV: 'test' });
  assert.equal(report.geminiAi.embeddingModel, 'gemini-embedding-2');
  assert.equal(report.geminiLiveTokenProvisioning.embeddingModel, 'gemini-embedding-2');
});
