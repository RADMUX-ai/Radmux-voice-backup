import fs from 'node:fs';
import path from 'node:path';

export interface ProductionPublicAsset {
  readonly fileName: string;
  readonly absolutePath: string;
}

const PRIVATE_PUBLIC_SUBTREES = new Set(['assets/aistudio']);

/**
 * Returns only public files that are explicitly safe to emit into a production build.
 *
 * Internal AI Studio material is intentionally retained in the Git workspace for
 * engineering workflows, but must never be copied into a customer-facing bundle.
 * Archived ZIP snapshots are also excluded from production output.
 */
export function collectProductionPublicAssets(publicRoot: string): readonly ProductionPublicAsset[] {
  const root = path.resolve(publicRoot);
  if (!fs.existsSync(root)) {
    throw new Error(`PUBLIC_ASSET_ROOT_MISSING: ${root}`);
  }

  const collected: ProductionPublicAsset[] = [];

  const visit = (directory: string): void => {
    const entries = fs.readdirSync(directory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      const fileName = path.relative(root, absolutePath).split(path.sep).join('/');
      const isPrivateAiStudioAsset =
        PRIVATE_PUBLIC_SUBTREES.has(fileName) ||
        [...PRIVATE_PUBLIC_SUBTREES].some((subtree) => fileName.startsWith(`${subtree}/`));

      if (isPrivateAiStudioAsset) {
        continue;
      }

      if (entry.isSymbolicLink()) {
        throw new Error(`PUBLIC_ASSET_SYMLINK_FORBIDDEN: ${fileName}`);
      }

      if (entry.isDirectory()) {
        visit(absolutePath);
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      if (fileName.toLowerCase().endsWith('.zip')) {
        continue;
      }

      collected.push({ fileName, absolutePath });
    }
  };

  visit(root);
  return collected.sort((left, right) => left.fileName.localeCompare(right.fileName));
}
