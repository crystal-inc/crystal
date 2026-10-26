import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { serializeNodeToSvg } from '../../src/svg-export';

/**
 * SINGLE-OWNER guard for the export routes.
 *
 * The Phase-5 export architecture funnels ALL vector (SVG) output through ONE
 * serializer — `@repo/engine/svg-export`'s `serializeNodeToSvg` — and ALL raster
 * (PNG/JPG) output through ONE channel (`@repo/renderer`'s `ExportChannel`
 * factories; guarded by that package's sibling `canonicalRoutes.test.ts`). The
 * plugin-host bridge and the universal-plugin SDK DELEGATE to these; they never
 * re-implement a route. This test fails the moment a SECOND SVG-document
 * serializer appears anywhere in the app/library source, so a future "quick
 * inline export" can't fork the canonical path silently.
 */

/** Walk up from `process.cwd()` for the monorepo root (the `pnpm-workspace.yaml` marker). */
function findRepoRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 12; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = join(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(
    'canonicalRoutes: could not locate pnpm-workspace.yaml (repo root)',
  );
}

/** All `.ts` / `.tsx` PRODUCTION source files under `dir` (skips tests + build/vendor). */
function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '__tests__'
    )
      continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.isFile() && /\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

const REPO_ROOT = findRepoRoot();

// Every source tree that could plausibly host an SVG serializer: the engine (the
// owner), the renderer, the shared product, both deployable hosts, and the plugin SDK.
const SCANNED_SRC_DIRS = [
  'packages/engine/src',
  'packages/renderer/src',
  'packages/client/product/src',
  'apps/web/src',
  'apps/native/src',
  'packages/plugins/universal-plugin/src',
].map((p) => join(REPO_ROOT, p));

// The SVG-document namespace, assembled so THIS test file never matches its own
// needle during the scan.
const SVG_DOC_NAMESPACE = ['http://www.w3.org', '2000', 'svg'].join('/');

describe('canonical SVG serializer route', () => {
  it('exposes exactly one serializer entry (serializeNodeToSvg)', () => {
    expect(typeof serializeNodeToSvg).toBe('function');
  });

  it('keeps runtime SVG document markup in the canonical serializer', () => {
    const emitters = SCANNED_SRC_DIRS.flatMap(sourceFiles)
      .filter((file) => readFileSync(file, 'utf8').includes(SVG_DOC_NAMESPACE))
      .map((file) => relative(REPO_ROOT, file).replaceAll('\\', '/'));

    // Standalone paint textures and UI artwork are SVG assets, not serializers
    // of a canvas subtree. Keep these exceptions explicit so a new export route
    // cannot silently bypass the canonical document serializer.
    const assetOwners = new Set([
      'packages/engine/src/html-export/emitTextPaint.ts',
      'packages/client/product/src/features/agent/ui/agentCanvasMotion.ts',
      'packages/client/product/src/features/agent/ui/agentCanvasPresentation.ts',
      'apps/native/src/host/createNativeHost.ts',
    ]);
    expect(emitters.filter((file) => !assetOwners.has(file))).toEqual([
      'packages/engine/src/svg-export/serialize.ts',
    ]);
  });

  it('has no second `*ToSvg` serializer function defined anywhere', () => {
    const definitions = new Set<string>();
    for (const file of SCANNED_SRC_DIRS.flatMap(sourceFiles)) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(
        /export\s+(?:async\s+)?function\s+(\w*[Tt]oSvg)\b/g,
      )) {
        definitions.add(match[1]!);
      }
    }
    expect([...definitions]).toEqual(['serializeNodeToSvg']);
  });
});
