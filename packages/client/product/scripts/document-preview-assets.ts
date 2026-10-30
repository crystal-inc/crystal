import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

export const documentPreviewDependencies = [
  '@extend-ai/react-docx',
  '@extend-ai/react-xlsx',
  '@extend-ai/react-pptx',
  'pdfjs-dist',
];

export const documentPreviewPrebundle = [
  '@extend-ai/react-docx > utif',
  '@extend-ai/react-docx > react-dom/server',
  '@extend-ai/react-pptx > regl',
];

/** Keep workers beside their engines and serve PDF resources locally, including in offline builds. */
export function documentPreviewAssets(): Plugin {
  const root = resolve(import.meta.dirname, '..');
  const directory = dirname(
    createRequire(resolve(root, 'package.json')).resolve(
      'pdfjs-dist/package.json',
    ),
  );
  const prefix = '/preview-assets/pdfjs/';
  const assets = async () => {
    const entries = await Promise.all(
      ['cmaps', 'standard_fonts', 'wasm'].map(async (group) => {
        const names = await readdir(resolve(directory, group));
        return names
          .filter((name) => !name.endsWith('.js') && !name.endsWith('.map'))
          .map(
            (name) =>
              [`${group}/${name}`, resolve(directory, group, name)] as const,
          );
      }),
    );
    return new Map<string, string>(entries.flat());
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
            file.endsWith('.wasm')
              ? 'application/wasm'
              : 'application/octet-stream',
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
