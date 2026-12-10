import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

export const documentPreviewDependencies = [
  '@extend-ai/react-docx',
  '@extend-ai/react-xlsx',
  '@extend-ai/react-pptx',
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
  '@extend-ai/react-pptx > regl',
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
