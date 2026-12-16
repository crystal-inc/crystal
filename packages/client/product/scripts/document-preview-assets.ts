import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';

const officeViewers = [
  '@extend-ai/react-docx',
  '@extend-ai/react-xlsx',
  '@extend-ai/react-pptx',
];

export const documentPreviewDependencies = [
  ...officeViewers,
  // The PDF engine finds its worker and WASM beside import.meta.url.
  '@embedpdf/engine',
  '@embedpdf/engine-runtime-wasm32',
];

export const documentPreviewPrebundle = [
  // What the unbundled PDF engine imports, found before a preview opens.
  '@embedpdf/engine > @embedpdf/engine-core/public',
  '@embedpdf/engine > @embedpdf/engine-core/runtime',
  '@embedpdf/engine > @embedpdf/core-fonts',
  '@embedpdf/engine > @embedpdf/default-fallback-fonts/library',
  '@extend-ai/react-docx > utif',
  '@extend-ai/react-docx > react-dom/server',
];

/**
 * Ship the PDF engine's licence and notice beside its WASM; Vite bundles the
 * engine's WASM and worker assets. CJK and Latin fallback fonts are not
 * shipped: `PdfFallbackFontLoader` fetches them from the CDN when a shown page
 * needs them.
 */
export function documentPreviewAssets(): Plugin {
  const root = resolve(import.meta.dirname, '..');
  const productRequire = createRequire(resolve(root, 'package.json'));
  const prefix = '/preview-assets/';
  const assets = () => {
    const engineRequire = createRequire(
      productRequire.resolve('@embedpdf/engine'),
    );
    const runtime = dirname(
      engineRequire.resolve('@embedpdf/engine-runtime-wasm32/wasm-url'),
    );
    return new Map<string, string>(
      ['LICENSE', 'NOTICE.md'].map(
        (name) => [`embedpdf/${name}`, resolve(runtime, name)] as const,
      ),
    );
  };
  return {
    name: 'crystal-document-preview-assets',
    configureServer(server) {
      const paths = assets();
      server.middlewares.use(async (request, response, next) => {
        const url = (request.url ?? '').split('?')[0]!;
        if (!url.startsWith(prefix)) return next();
        const file = paths.get(url.slice(prefix.length));
        if (!file) {
          response.statusCode = 404;
          response.end();
          return;
        }
        try {
          const bytes = await readFile(file);
          response.setHeader('Content-Type', 'text/plain');
          response.end(bytes);
        } catch {
          response.statusCode = 404;
          response.end();
        }
      });
    },
    async generateBundle() {
      for (const [name, path] of assets())
        this.emitFile({
          type: 'asset',
          fileName: `${prefix.slice(1)}${name}`,
          source: await readFile(path),
        });
    },
  };
}

/**
 * The Office viewers each bundle their own copy of the same lazy data modules: the fallback
 * fonts (Arimo, Carlito, Cousine, Tinos, Aptos stand-ins) and the chart engine payload, once
 * for the page and once for their workers. Each copy is a separate chunk, so the app would ship
 * every font three or four times. Import every data module that exports the same values from
 * one file, so each is emitted once and shared by the page and the workers. Only modules that
 * import nothing and export plain data qualify: anything else may differ between packages.
 */
export function documentPreviewSharedData(): Plugin {
  const root = resolve(import.meta.dirname, '..');
  const productRequire = createRequire(resolve(root, 'package.json'));
  let shared: Promise<Map<string, string>> | undefined;
  const sharedModules = async () => {
    const byContent = new Map<string, string[]>();
    for (const viewer of officeViewers) {
      const dist = join(
        dirname(
          await realpath(productRequire.resolve(`${viewer}/package.json`)),
        ),
        'dist',
      );
      for (const name of await readdir(dist)) {
        if (!name.endsWith('.js')) continue;
        const path = join(dist, name);
        const code = await readFile(path, 'utf8');
        if (/\bimport\b|\bexport\b[^;]*\bfrom\b/.test(code)) continue;
        // Each viewer's bundler prints the same data differently: compare what it exports.
        const module = (await import(pathToFileURL(path).href).catch(
          () => null,
        )) as Record<string, unknown> | null;
        if (!module) continue;
        const exports = Object.entries(module).toSorted(([a], [b]) =>
          a.localeCompare(b),
        );
        if (exports.some(([, value]) => typeof value === 'function')) continue;
        const key = createHash('sha256')
          .update(JSON.stringify(exports))
          .digest('hex');
        byContent.set(key, [...(byContent.get(key) ?? []), path]);
      }
    }
    const canonical = new Map<string, string>();
    for (const paths of byContent.values()) {
      if (paths.length < 2) continue;
      const [first] = paths.toSorted();
      for (const path of paths) canonical.set(path, first!);
    }
    return canonical;
  };
  return {
    name: 'crystal-document-preview-shared-data',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer?.includes('/@extend-ai/') || !source.startsWith('./'))
        return null;
      const resolved = await this.resolve(source, importer, {
        ...options,
        skipSelf: true,
      });
      if (!resolved) return null;
      const id = (await (shared ??= sharedModules())).get(resolved.id);
      return id ? { ...resolved, id } : null;
    },
  };
}
