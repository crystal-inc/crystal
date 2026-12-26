import { readdir, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import { documentPreviewSingleEngine } from '../../../scripts/document-preview-assets';

const require = createRequire(import.meta.url);

type Handler = (source: string, importer?: string) => string | null;
const resolverOf = (plugin: Plugin) =>
  (plugin.resolveId as unknown as { handler: Handler }).handler;

/** The modules of the installed PDF engine and every module they import on demand. */
async function engineImports() {
  const entry = await realpath(require.resolve('@embedpdf/engine'));
  const dist = dirname(entry);
  const imports: { importer: string; source: string }[] = [];
  for (const name of await readdir(dist)) {
    // `portable` is the entry for bundlers that emit no files; the apps never import it.
    if (!name.endsWith('.js') || name === 'portable.js') continue;
    const importer = join(dist, name);
    const code = await readFile(importer, 'utf8');
    for (const [, source] of code.matchAll(/\bimport\("([^"]+)"\)/g))
      imports.push({ importer, source: source! });
  }
  return imports;
}

describe('the PDF engine in an app build', () => {
  // Each copy is about 1 MB of an app's size. If a release renames one, this fails instead of
  // the app growing unnoticed.
  it('leaves out the two copies of its worker the apps never start', async () => {
    const resolve = resolverOf(documentPreviewSingleEngine());
    const left = (await engineImports())
      .filter(({ source, importer }) => resolve(source, importer))
      .map(({ source }) => source.replace(/-[\w-]{8}\.js$/, ''));
    expect(left.toSorted()).toEqual([
      '#inline-transport',
      './embedpdf-worker.source',
    ]);
  });

  it('touches no other package and no dev server', () => {
    const plugin = documentPreviewSingleEngine();
    expect(plugin.apply).toBe('build');
    expect(
      resolverOf(plugin)('#inline-transport', '/node_modules/other/index.js'),
    ).toBeNull();
  });
});
