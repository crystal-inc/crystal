import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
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

/** Serve PDF fallback fonts locally; Vite bundles each engine's WASM and worker assets. */
export function documentPreviewAssets(): Plugin {
  const root = resolve(import.meta.dirname, '..');
  const productRequire = createRequire(resolve(root, 'package.json'));
  const engineRequire = createRequire(
    productRequire.resolve('@embedpdf/engines'),
  );
  const prefix = '/preview-assets/pdf-fonts/';
  const assets = async () => {
    const families = ['jp', 'kr', 'sc', 'tc', 'arabic', 'hebrew', 'latin'];
    const entries = await Promise.all(
      families.map(async (family) => {
        const directory = resolve(
          dirname(engineRequire.resolve(`@embedpdf/fonts-${family}`)),
          '../fonts',
        );
        const names = await readdir(directory);
        const fonts = names
          .filter((name) => /\.(ttf|otf)$/.test(name))
          .map(
            (name) => [`${family}/${name}`, resolve(directory, name)] as const,
          );
        return [
          ...fonts,
          [`${family}/LICENSE`, resolve(directory, '../LICENSE')] as const,
        ];
      }),
    );
    const paths = new Map<string, string>(entries.flat());
    const pdfium = dirname(productRequire.resolve('@embedpdf/pdfium'));
    for (const name of ['LICENSE', 'LICENSE.pdfium'])
      paths.set(`pdfium/${name}`, resolve(pdfium, '../', name));
    return paths;
  };
  return {
    name: 'crystal-document-preview-assets',
    async configureServer(server) {
      const paths = await assets();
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
          response.setHeader(
            'Content-Type',
            file.endsWith('.ttf')
              ? 'font/ttf'
              : file.endsWith('.otf')
                ? 'font/otf'
                : 'text/plain',
          );
          response.end(bytes);
        } catch {
          response.statusCode = 404;
          response.end();
        }
      });
    },
    async generateBundle() {
      for (const [name, path] of await assets())
        this.emitFile({
          type: 'asset',
          fileName: `${prefix.slice(1)}${name}`,
          source: await readFile(path),
        });
    },
  };
}
