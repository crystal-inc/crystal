import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  createRenderCoreExportChannel,
  createAsyncRenderCoreExportChannel,
  createStubExportChannel,
} from '../../../src/render-core/readback/ExportChannel';

/**
 * SINGLE-OWNER guard for the RASTER export route (the raster counterpart of the
 * engine's `canonicalRoutes.test.ts`, which owns the vector/SVG route).
 *
 * All PNG/JPG bytes cross the wasm/native boundary through ONE place —
 * `render-core/readback/ExportChannel.ts` — via the `_export_node` FFI. Nothing else in
 * the renderer calls that export or mints an `ExportChannel`. This fails the
 * moment a second raster path appears inside the renderer, so the render-core
 * boundary can't be forked silently.
 */

function findRepoRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 12; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = join(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('canonicalRoutes: could not locate pnpm-workspace.yaml (repo root)');
}

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '__tests__') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.isFile() && /\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

const REPO_ROOT = findRepoRoot();
const RENDERER_SRC = join(REPO_ROOT, 'packages/renderer/src');
const CANONICAL = 'packages/renderer/src/render-core/readback/ExportChannel.ts';

describe('canonical raster export route', () => {
  it('exposes the ExportChannel factories from one module', () => {
    expect(typeof createRenderCoreExportChannel).toBe('function');
    expect(typeof createAsyncRenderCoreExportChannel).toBe('function');
    expect(typeof createStubExportChannel).toBe('function');
  });

  it('is the ONLY file in the renderer that calls the `_export_node` raster FFI', () => {
    const callers = sourceFiles(RENDERER_SRC)
      .filter((file) => /\b_export_node\b/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(REPO_ROOT, file).replaceAll('\\', '/'));

    expect(callers).toEqual([CANONICAL]);
  });

  it('defines every `*ExportChannel` factory in that one module', () => {
    const perFile = new Map<string, string[]>();
    for (const file of sourceFiles(RENDERER_SRC)) {
      const names = [...readFileSync(file, 'utf8').matchAll(/export\s+function\s+(\w*ExportChannel)\b/g)].map(
        (m) => m[1]!,
      );
      if (names.length > 0) perFile.set(relative(REPO_ROOT, file).replaceAll('\\', '/'), names);
    }
    expect([...perFile.keys()]).toEqual([CANONICAL]);
  });
});
