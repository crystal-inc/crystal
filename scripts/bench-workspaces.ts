// The bench scenes every local account finds as its "Performance" project.
// The product builds their document templates; the local server turns them
// into each account's workspaces when that account opens its catalog. The
// server reads the templates through LOCAL_BENCH_WORKSPACES_DIR (see serverEnv).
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
 * Build (or reuse) the templates before the server starts. A failure leaves
 * the stack usable: the server simply finds no templates and logs it.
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
      `Bench workspaces were not built (${build.error?.message ?? `exit ${build.status}`}); the Performance project will be missing.`,
    );
}
