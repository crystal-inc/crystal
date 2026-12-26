import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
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
 * The PDF engine carries its worker's code three times, about 1 MB each: the worker file the apps
 * start, the same code as a string for a page whose scripts are on another origin, and a build for
 * environments without `Worker`. A built app serves its own scripts to browsers with workers, so
 * leave the last two out. The native dev server is on another origin than its page and does start
 * the string copy, so only builds drop them.
 */
export function documentPreviewSingleEngine(): Plugin {
  const unused = '\0crystal-pdf-engine-unused-copy';
  return {
    name: 'crystal-document-preview-single-engine',
    apply: 'build',
    resolveId: {
      order: 'pre',
      handler(source, importer) {
        if (!importer?.includes('/@embedpdf/engine/')) return null;
        return source === '#inline-transport' ||
          /^\.\/embedpdf-worker\.source-[\w-]+\.js$/.test(source)
          ? unused
          : null;
      },
    },
    load(id) {
      return id === unused
        ? `throw new Error('This build starts the PDF engine only from its worker file');`
        : null;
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

/** The pinned public copy of a file of an installed Office viewer: same package, same version. */
const RUNTIME_ORIGIN = 'https://cdn.jsdelivr.net/npm/';
const RUNTIME_QUERY = '?preview-runtime';
/** The viewers whose parsers load on demand; the PowerPoint viewer still ships its own. */
const runtimeViewers = ['@extend-ai/react-docx', '@extend-ai/react-xlsx'];

/**
 * The Office viewers' parsers (WebAssembly, 4 to 15 MB each) are not shipped. A renderer imports
 * `<viewer>/<file>.wasm?preview-runtime` and gets the immutable CDN URL of that file in the
 * installed version with its SHA-256 and size, all read from `node_modules` at build time, so a
 * version bump changes them with no edit. The renderer fetches the parser when its first preview
 * opens; the native app downloads it once into its per-user store (`preview_runtimes`).
 *
 * A viewer still names its WebAssembly beside `import.meta.url` as a default it never reaches
 * once a source is set (and the chart engine's plain build as a fallback for browsers without
 * `DecompressionStream`): those defaults point at the same CDN copy, so no binary is bundled.
 * `source: 'local'` serves the installed files instead, for tests that must not use the network.
 */
export function documentPreviewRuntimes({
  source,
}: {
  source: 'cdn' | 'local';
}): Plugin {
  const root = resolve(import.meta.dirname, '..');
  const productRequire = createRequire(resolve(root, 'package.json'));
  const packages = new Map<string, Promise<{ dir: string; version: string }>>();
  const installed = (name: string) => {
    let entry = packages.get(name);
    if (!entry) {
      entry = (async () => {
        const manifest = await realpath(
          productRequire.resolve(`${name}/package.json`),
        );
        const { version } = JSON.parse(await readFile(manifest, 'utf8')) as {
          version: string;
        };
        return { dir: dirname(manifest), version };
      })();
      packages.set(name, entry);
    }
    return entry;
  };
  const viewerOf = (id: string) =>
    runtimeViewers.find((viewer) => id.includes(`/${viewer}/`));
  return {
    name: 'crystal-document-preview-runtimes',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (!id.endsWith(RUNTIME_QUERY)) return null;
      const specifier = id.slice(0, -RUNTIME_QUERY.length);
      const viewer = runtimeViewers.find((name) =>
        specifier.startsWith(`${name}/`),
      );
      if (!viewer || !specifier.endsWith('.wasm'))
        this.error(`${id}: not an Office viewer's WebAssembly`);
      const resolved = await this.resolve(specifier, importer, {
        skipSelf: true,
      });
      if (!resolved) this.error(`${id}: not installed`);
      return `\0${resolved.id}${RUNTIME_QUERY}`;
    },
    async load(id) {
      if (!id.startsWith('\0') || !id.endsWith(RUNTIME_QUERY)) return null;
      const path = id.slice(1, -RUNTIME_QUERY.length);
      const viewer = viewerOf(path);
      if (!viewer) return null;
      const { dir, version } = await installed(viewer);
      const file = relative(dir, await realpath(path))
        .split(sep)
        .join('/');
      const bytes = await readFile(path);
      const runtime = {
        url: `${RUNTIME_ORIGIN}${viewer}@${version}/${file}`,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.byteLength,
      };
      if (source === 'cdn') return `export default ${JSON.stringify(runtime)};`;
      return [
        `import url from ${JSON.stringify(`${path}?url`)};`,
        `export default { ...${JSON.stringify(runtime)}, url };`,
      ].join('\n');
    },
    async transform(code, id) {
      if (source !== 'cdn' || !code.includes('.wasm')) return null;
      const viewer = viewerOf(id);
      if (!viewer) return null;
      const { dir, version } = await installed(viewer);
      const module = relative(dir, dirname(id.split('?')[0]!));
      const replaced = code.replace(
        /new URL\(\s*["'](?:\.\/)?([\w.-]+\.wasm)["']\s*,\s*import\.meta\.url\s*\)/g,
        (_, file: string) =>
          `new URL(${JSON.stringify(
            `${RUNTIME_ORIGIN}${viewer}@${version}/${[...module.split(sep), file].filter(Boolean).join('/')}`,
          )})`,
      );
      return replaced === code ? null : { code: replaced, map: null };
    },
  };
}

/**
 * The spreadsheet viewer starts its worker from a file URL, so the worker can load chunks beside
 * it: split it even where the app keeps its Blob-inlined workers whole (native). Its fonts and
 * chart engine then stay separate chunks shared with the page, loaded only by a sheet that uses
 * them, instead of being inlined into the worker.
 */
export function documentPreviewSplitWorkers(): Plugin {
  let split = false;
  return {
    name: 'crystal-document-preview-split-workers',
    options({ input }) {
      const entries =
        typeof input === 'string'
          ? [input]
          : Array.isArray(input)
            ? input
            : Object.values(input ?? {});
      split = entries.some((entry) =>
        /\/@extend-ai\/react-xlsx\/dist\/xlsx-worker\.js$/.test(entry),
      );
      return null;
    },
    outputOptions(output) {
      return split ? { ...output, codeSplitting: true } : null;
    },
  };
}
