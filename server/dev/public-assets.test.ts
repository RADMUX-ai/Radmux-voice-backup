import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { collectProductionPublicAssets } from './public-assets';

test('[Local Security] production public asset allowlist excludes internal AI Studio source material and ZIP archives', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'radmux-public-assets-'));
  const publicRoot = path.join(tempRoot, 'public');

  try {
    fs.mkdirSync(path.join(publicRoot, 'widget'), { recursive: true });
    fs.mkdirSync(path.join(publicRoot, 'assets', 'aistudio'), { recursive: true });
    fs.mkdirSync(path.join(publicRoot, 'downloads'), { recursive: true });

    fs.writeFileSync(path.join(publicRoot, 'widget', 'radmux-loader.js'), 'window.RADMUX = true;');
    fs.writeFileSync(path.join(publicRoot, 'favicon.svg'), '<svg/>');
    fs.writeFileSync(path.join(publicRoot, 'assets', 'aistudio', 'commercial-facts.json'), '{"status":"draft"}');
    fs.writeFileSync(path.join(publicRoot, 'assets', 'aistudio', 'nested.md'), 'internal');
    fs.writeFileSync(path.join(publicRoot, 'downloads', 'old-project.zip'), 'archive');

    const assets = collectProductionPublicAssets(publicRoot);
    const names = assets.map((asset) => asset.fileName);

    assert.deepEqual(names, ['favicon.svg', 'widget/radmux-loader.js']);
    assert.ok(assets.every((asset) => fs.existsSync(asset.absolutePath)));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('[Local Security] production public asset collector fails closed for symbolic links', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'radmux-public-assets-link-'));
  const publicRoot = path.join(tempRoot, 'public');

  try {
    fs.mkdirSync(publicRoot, { recursive: true });
    fs.writeFileSync(path.join(tempRoot, 'outside.txt'), 'outside');
    fs.symlinkSync(path.join(tempRoot, 'outside.txt'), path.join(publicRoot, 'outside-link.txt'));

    assert.throws(
      () => collectProductionPublicAssets(publicRoot),
      /PUBLIC_ASSET_SYMLINK_FORBIDDEN/,
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
