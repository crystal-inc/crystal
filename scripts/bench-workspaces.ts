// Offline benchmark assets for development only: the devtools launcher imports
// prepared .crystal files through the ordinary file importer. Local v2 accounts
// also use the raw document templates for their Performance project via
// LOCAL_BENCH_WORKSPACES_DIR (see serverEnv).
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Built templates by content digest, and `current` pointing at the newest. */
export const BENCH_WORKSPACES_CACHE = resolve(
  root,
  'node_modules/.cache/crystal-bench-workspaces',
);
export const BENCH_WORKSPACES_DIR = resolve(BENCH_WORKSPACES_CACHE, 'current');

/**
 * Build (or reuse) the assets before development starts. Failure leaves the
 * stack usable; the launcher reports that its prepared files are unavailable.
 */
export function prepareBenchWorkspaces(log: (message: string) => void): void {
  const build = spawnSync(
    'pnpm',
    [
      '--filter',
      '@repo/product',
      'exec',
      'tsx',
      'scripts/build-bench-workspaces.ts',
      '--cache',
      BENCH_WORKSPACES_CACHE,
    ],
    { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  if (build.error || build.status !== 0)
    log(
      `Bench workspaces were not built (${build.error?.message ?? `exit ${build.status}`}); editable benchmark scenes may be unavailable.`,
    );
}
