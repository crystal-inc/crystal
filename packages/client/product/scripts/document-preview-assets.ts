import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

export const documentPreviewDependencies = [
  '@extend-ai/react-docx',
  '@extend-ai/react-xlsx',
  '@extend-ai/react-pptx',
  '@embedpdf/pdfium',
];

export const documentPreviewPrebundle = [
  '@embedpdf/models',
  '@extend-ai/react-docx > utif',
  '@extend-ai/react-docx > react-dom/server',
  '@extend-ai/react-pptx > regl',
];

/**
 * Ship PDFium's licence beside its WASM; Vite bundles each engine's WASM and
 * worker assets. PDF fallback fonts are not shipped: `PdfEngine` fetches them
 * from the CDN when a previewed document needs them.
 */
export function documentPreviewAssets(): Plugin {
  const root = resolve(import.meta.dirname, '..');
  const productRequire = createRequire(resolve(root, 'package.json'));
  const prefix = '/preview-assets/';
  const assets = () => {
    const pdfium = dirname(productRequire.resolve('@embedpdf/pdfium'));
    return new Map<string, string>(
      ['LICENSE', 'LICENSE.pdfium'].map(
        (name) => [`pdfium/${name}`, resolve(pdfium, '../', name)] as const,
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
