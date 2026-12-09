import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const PRODUCT = join(import.meta.dirname, '..');
const REPO = join(PRODUCT, '../../..');

/** Paths removed by the unified agent cutover and their forbidden import fragments. */
const REMOVED: readonly Readonly<{
  path: string;
  specifiers: readonly string[];
}>[] = [
  {
    path: 'src/features/design-agent',
    specifiers: ['features/design-agent', '@repo/product/design-agent'],
  },
  { path: 'src/features/canvas-work', specifiers: ['features/canvas-work'] },
  {
    path: 'src/features/editor/devtools/tabs/design-run',
    specifiers: ['tabs/design-run'],
  },
  {
    path: '../../../testing/e2e/harness/design-agent',
    specifiers: ['harness/design-agent'],
  },
  {
    path: '../../../testing/e2e/specs/editor/design-agent',
    specifiers: ['specs/editor/design-agent'],
  },
  {
    path: 'src/features/conversations',
    specifiers: ['features/conversations'],
  },
  {
    path: 'src/features/editor/ai-chat',
    specifiers: ['features/editor/ai-chat'],
  },
];

const ROOTS = [
  join(PRODUCT, 'src'),
  join(PRODUCT, '__tests__'),
  join(REPO, 'apps/web/src'),
  join(REPO, 'apps/native/src'),
  join(REPO, 'testing/e2e'),
];
const SKIP = new Set(['node_modules', 'dist', 'artifacts', '.turbo']);

function* sourceFiles(directory: string): Generator<string> {
  if (!existsSync(directory)) return;
  for (const name of readdirSync(directory)) {
    if (SKIP.has(name)) continue;
    const path = join(directory, name);
    if (statSync(path).isDirectory()) yield* sourceFiles(path);
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name)) yield path;
  }
}

const quoted = (fragment: string) =>
  new RegExp(
    `["'\x60](?:[^"'\x60]*/)?${fragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.[a-z]+)?(?:/[^"'\x60]*)?["'\x60]`,
  );

describe('removed legacy surface (unified agent, phase 5)', () => {
  it.each(REMOVED)('$path no longer exists', ({ path }) => {
    expect(existsSync(join(PRODUCT, path))).toBe(false);
  });

  it('no module imports a removed path', () => {
    const offenders: string[] = [];
    for (const root of ROOTS) {
      for (const file of sourceFiles(root)) {
        if (file.endsWith('removed-legacy-surface.test.ts')) continue;
        const source = readFileSync(file, 'utf8');
        for (const { specifiers } of REMOVED) {
          for (const specifier of specifiers) {
            if (quoted(specifier).test(source))
              offenders.push(`${relative(REPO, file)} → ${specifier}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the editor core no longer knows design-agent commit receipts', () => {
    const core = join(PRODUCT, 'src/features/editor/core/workspace');
    const offenders = [...sourceFiles(core)].filter((file) =>
      /DesignAgentCommitReceipt|lastDesignAgentReceipt/.test(
        readFileSync(file, 'utf8'),
      ),
    );
    expect(offenders.map((file) => relative(PRODUCT, file))).toEqual([]);
  });

  it('@repo/workspace exports nothing only the removed design-run system used', () => {
    const workspaceSrc = join(REPO, 'packages/workspace/src');
    const candidateBarrel = join(workspaceSrc, 'operations/candidate/index.ts');
    const barrels =
      readFileSync(join(workspaceSrc, 'index.ts'), 'utf8') +
      (existsSync(candidateBarrel)
        ? readFileSync(candidateBarrel, 'utf8')
        : '');
    for (const name of [
      'commitDesignAgentTransaction',
      'readDesignAgentCommitReceipt',
      'parseDesignAgentCommitReceipt',
      'applyLiveDesignCheckpoint',
      'liveDesignNodeId',
    ]) {
      expect(barrels, name).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
  });
});
