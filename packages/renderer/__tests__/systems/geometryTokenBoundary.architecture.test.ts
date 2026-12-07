/**
 * Permanent architecture invariant: geometry never reads Token state.
 *
 * Scene Geometry (`renderer/src/systems/**`) and the engine modules it
 * projects with (`scene/`, `layout/`, instance resolution in `scene/`) read
 * node components and the LocalScene only. A Token change reaches them solely
 * through the values propagation writes into consumers, which the node
 * journal names — the scoped projection of a Token frame relies on that.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../',
);

const GUARDED_ROOTS = [
  'packages/renderer/src/systems',
  'packages/engine/src/scene',
  'packages/engine/src/layout',
];

/**
 * Pure storage-key codecs for `valueSources` (a node component), not Token
 * state: the binding-target key format lives in `tokens/binding/targets`.
 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  'packages/engine/src/scene/valueSourceRangeKeys.ts': [
    '../tokens/binding/targets',
  ],
  'packages/engine/src/scene/textFillSourceHydration.ts': [
    '../tokens/binding/targets',
  ],
};

const IMPORT_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;
const TOKEN_STORE_READ = /\b(getTokenStore|tokenStore)\b/;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.d\.ts$/.test(entry))
      out.push(path);
  }
  return out;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/** Whether a specifier resolves into the engine's Token module. */
function reachesTokens(file: string, specifier: string): boolean {
  if (/^@repo\/engine\/tokens(\/|$)/.test(specifier)) return true;
  if (!specifier.startsWith('.')) return false;
  const target = relative(
    REPO_ROOT,
    resolve(REPO_ROOT, dirname(file), specifier),
  )
    .split('\\')
    .join('/');
  return (
    target === 'packages/engine/src/tokens' ||
    target.startsWith('packages/engine/src/tokens/')
  );
}

function violationsIn(file: string, code: string): string[] {
  const found: string[] = [];
  const allowed = ALLOWED[file] ?? [];
  for (const match of code.matchAll(IMPORT_SPECIFIER)) {
    const specifier = match[1]!;
    if (reachesTokens(file, specifier) && !allowed.includes(specifier))
      found.push(`${file}: imports ${specifier}`);
  }
  const read = TOKEN_STORE_READ.exec(code);
  if (read) found.push(`${file}: reads ${read[1]}`);
  return found;
}

function scan(): { files: string[]; violations: string[] } {
  const files: string[] = [];
  const violations: string[] = [];
  for (const root of GUARDED_ROOTS) {
    for (const path of sourceFiles(join(REPO_ROOT, root))) {
      const file = relative(REPO_ROOT, path).split('\\').join('/');
      files.push(file);
      violations.push(
        ...violationsIn(file, stripComments(readFileSync(path, 'utf8'))),
      );
    }
  }
  return { files, violations };
}

describe('geometry reads no Token state', () => {
  it('scans the modules it guards', () => {
    expect(scan().files).toEqual(
      expect.arrayContaining([
        'packages/renderer/src/systems/SceneGeometryProjection.ts',
        'packages/engine/src/scene/resolvedInstanceTree.ts',
        'packages/engine/src/layout/flex/index.ts',
      ]),
    );
  });

  it('imports no Token module and reads no TokenStore', () => {
    expect(scan().violations).toEqual([]);
  });

  it('recognises each forbidden shape', () => {
    const geometry = 'packages/renderer/src/systems/x.ts';
    const scene = 'packages/engine/src/scene/x.ts';
    expect(
      violationsIn(geometry, "import { resolve } from '@repo/engine/tokens';"),
    ).toHaveLength(1);
    expect(
      violationsIn(scene, "import type { Token } from '../tokens/types';"),
    ).toHaveLength(1);
    expect(violationsIn(scene, "const m = import('../tokens');")).toHaveLength(
      1,
    );
    expect(
      violationsIn(geometry, 'const store = doc.getTokenStore();'),
    ).toHaveLength(1);
    expect(violationsIn(scene, "import { a } from './tokensLike';")).toEqual(
      [],
    );
    expect(
      violationsIn(geometry, "import { x } from '@repo/engine/nodes';"),
    ).toEqual([]);
  });
});
