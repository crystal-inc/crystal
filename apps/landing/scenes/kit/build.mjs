/**
 * Author-time building blocks for scene pages. A scene's `build.mjs` renders
 * real product components in Node, compiles the product stylesheet for the
 * classes they produced, bundles its runtime for the browser and writes one
 * static page to public/scenes/<id>.html. Nothing here runs at view time.
 */
import { execFileSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromStore } from './store.mjs';

const landing = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const root = resolve(landing, '../..');
const product = join(root, 'packages/client/product');
const require = createRequire(join(landing, 'package.json'));
const rootRequire = createRequire(join(root, 'package.json'));
const { build } = createRequire(rootRequire.resolve('tsx'))('esbuild');
const installedRoot = dirname(await realpath(join(root, 'node_modules')));

export const paths = {
  landing,
  root,
  product,
  scenes: join(landing, 'scenes'),
  output: join(landing, 'public/scenes'),
};

/**
 * The editor's window around a scene's canvas: its stylesheets, and its markup
 * from the parts chrome/window.jsx renders. `chat` is the open chat's column,
 * `canvas` what stands on the canvas, `over` what stands over the window.
 * `active` puts its traffic lights in colour, as on the window with focus.
 */
export const editorWindow = {
  html: ({
    parts,
    sidebar = 'open',
    active = false,
    attributes = '',
    chat = '',
    canvas,
    over = '',
  }) => `<div class="window" data-sidebar="${sidebar}"${attributes}>
  <span class="traffic-lights"${active ? ' data-active' : ''} aria-hidden="true"><i></i><i></i><i></i></span>
  ${parts.sidebar}
  <div class="main">
    <div class="bar">${parts.titlebar}</div>
    <div class="surface">
      ${chat}
      <div class="canvas">
        ${canvas}
      </div>
    </div>
  </div>
  ${over}
</div>`,
  css: async () =>
    (
      await Promise.all(
        ['traffic-lights.css', 'window.css'].map((name) =>
          readFile(join(paths.scenes, 'kit/chrome', name), 'utf8'),
        ),
      )
    ).join('\n'),
};

/** Product imports resolve exactly as they do in the editor. */
const productResolution = {
  alias: {
    '@': join(product, 'src'),
    '@repo/ui-kit': join(root, 'packages/client/ui-kit/src'),
    react: dirname(require.resolve('react/package.json')),
    'react-dom': dirname(require.resolve('react-dom/package.json')),
  },
  define: {
    'import.meta.env': '{"DEV":false,"PROD":true,"MODE":"production"}',
  },
  nodePaths: [
    join(product, 'node_modules'),
    join(root, 'packages/client/ui-kit/node_modules'),
    join(root, 'node_modules'),
    join(installedRoot, 'packages/client/product/node_modules'),
    join(installedRoot, 'packages/client/ui-kit/node_modules'),
  ],
  logLevel: 'error',
};

async function withTemporary(work, parent = tmpdir()) {
  await mkdir(parent, { recursive: true });
  const temporary = await mkdtemp(join(parent, 'crystal-scene-'));
  try {
    return await work(temporary);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/**
 * What the editor loads at run time and a static render never uses: Vite's
 * `?url` asset imports (fonts, workers), each an empty URL, and the canvas
 * text shaper, whose module instantiates its wasm as it loads (the renderer
 * calls it only to shape canvas text).
 */
const runtimeOnly = {
  name: 'runtime-only',
  setup(builder) {
    builder.onResolve({ filter: /^harfbuzzjs$/ }, ({ path }) => ({
      path,
      namespace: 'runtime-only',
    }));
    builder.onLoad(
      { filter: /^harfbuzzjs$/, namespace: 'runtime-only' },
      () => ({
        contents: 'export {};',
        loader: 'js',
      }),
    );
    builder.onResolve({ filter: /\?url$/ }, ({ path }) => ({
      path,
      namespace: 'asset-url',
    }));
    builder.onLoad({ filter: /.*/, namespace: 'asset-url' }, () => ({
      contents: "export default '';",
      loader: 'js',
    }));
  },
};

/**
 * Bundle a JSX entry for Node, run it, and parse the JSON it prints. Returns
 * `{ data, css }`: the entry's output and the CSS its components imported.
 * The bundle is an ES module, as the product is: some of its dependencies
 * initialise with top-level await.
 */
export async function renderProduct(entry) {
  return withTemporary(
    async (temporary) => {
      await build({
        ...productResolution,
        entryPoints: [entry],
        outdir: temporary,
        outExtension: { '.js': '.mjs' },
        bundle: true,
        platform: 'node',
        format: 'esm',
        jsx: 'automatic',
        plugins: [runtimeOnly],
        // Read their own data files at run time, from beside their modules.
        external: ['css-tree'],
        // Bundled CommonJS dependencies call require() for Node's built-ins.
        banner: {
          js: "import { createRequire as __sceneRequire } from 'node:module'; const require = __sceneRequire(import.meta.url);",
        },
        loader: {
          '.css': 'css',
          '.svg': 'dataurl',
          '.png': 'dataurl',
          '.wasm': 'empty',
        },
      });
      const name = basename(entry, extname(entry));
      const data = JSON.parse(
        execFileSync(process.execPath, [join(temporary, `${name}.mjs`)], {
          encoding: 'utf8',
        }),
      );
      const css = await readFile(join(temporary, `${name}.css`), 'utf8').catch(
        () => '',
      );
      return { data, css };
      // Inside the product package, so its external dependencies resolve.
    },
    join(product, 'node_modules/.cache'),
  );
}

/**
 * Render editor panels that only draw from a live document (the Layers tree,
 * the Properties panel): `capture` is a test file that opens one in the
 * product's own `dom` test project (its in-memory workspace, its jsdom) and
 * writes its markup as JSON to SCENE_CAPTURE_OUT. It runs from a copy under
 * the product's tests, where that project collects it, removed afterwards.
 * `env` reaches it as SCENE_CAPTURE_<NAME>.
 */
export async function renderInEditor(capture, env = {}) {
  const folder = join(product, '__tests__/_scene-capture');
  const name = `${basename(capture, extname(capture))}.dom.test.tsx`;
  const copy = join(folder, name);
  return withTemporary(async (temporary) => {
    const out = join(temporary, 'capture.json');
    await mkdir(folder, { recursive: true });
    await writeFile(copy, await readFile(capture, 'utf8'));
    try {
      execFileSync(
        join(product, 'node_modules/.bin/vitest'),
        ['run', '--project', 'dom', `__tests__/_scene-capture/${name}`],
        {
          cwd: product,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            SCENE_CAPTURE_OUT: out,
            ...Object.fromEntries(
              Object.entries(env).map(([key, value]) => [
                `SCENE_CAPTURE_${key.toUpperCase()}`,
                value,
              ]),
            ),
          },
        },
      );
    } catch (error) {
      const output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
      throw new Error(`The editor capture failed:\n${output.slice(-4000)}`);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
    return JSON.parse(await readFile(out, 'utf8'));
  });
}

/** What the product's fonts are for in a scene: Latin text and its punctuation. */
const LATIN = 'U+0000-024F, U+2000-206F, U+20A0-20CF, U+2190-2193';

/**
 * A stylesheet's font faces as the landing serves them: the product's own
 * files, from `public/fonts`. For Latin only, or a Mac, which draws the text in
 * its own font, would load all of Inter for a symbol like ◆ that it also has.
 */
export function serveFonts(css) {
  return css.replaceAll(/@font-face\s*\{[^}]*\}/g, (face) =>
    face
      .replace('../assets/fonts/', '/fonts/')
      .replace(/\s*\}$/, `\n  unicode-range: ${LATIN};\n}`),
  );
}

/** The product's Tailwind stylesheet, compiled for the classes used in `html`. */
export async function productCss(html) {
  const { compile } = createRequire(require.resolve('@tailwindcss/postcss'))(
    '@tailwindcss/node',
  );
  const stylesPath = join(product, 'src/styles');
  const source = (await readFile(join(stylesPath, 'index.css'), 'utf8'))
    .replace(/@source[^;]+;/g, '')
    .replace(
      "@import 'tailwindcss';",
      `@import '${require.resolve('tailwindcss/index.css')}';`,
    );
  const compiler = await compile(source, {
    base: stylesPath,
    onDependency() {},
  });
  const classes = [...html.matchAll(/class="([^"]*)"/g)].flatMap((match) =>
    match[1].split(/\s+/),
  );
  return serveFonts(compiler.build(classes));
}

/** Bundle a browser entry (TS or JS) into one script and its CSS: `{ js, css }`. */
export async function bundleBrowser(entry) {
  return withTemporary(async (temporary) => {
    await build({
      ...productResolution,
      entryPoints: [entry],
      outdir: temporary,
      bundle: true,
      platform: 'browser',
      format: 'iife',
      target: 'es2022',
      minify: true,
    });
    const name = basename(entry, extname(entry));
    const js = await readFile(join(temporary, `${name}.js`), 'utf8');
    const css = await readFile(join(temporary, `${name}.css`), 'utf8').catch(
      () => '',
    );
    return { js, css };
  });
}

/**
 * Convert an image to WebP at `dest`: a file path, or `{ buffer, raw }` for
 * raw pixels (`raw` is sharp's `{ width, height, channels }`).
 */
export async function webp(src, dest, quality) {
  await mkdir(dirname(dest), { recursive: true });
  const sharp = fromStore('sharp');
  const image = src.raw ? sharp(src.buffer, { raw: src.raw }) : sharp(src);
  await image.webp({ quality }).toFile(dest);
}

/** Where a scene's assets go on disk, and the URL they are served from. */
export function assetPath(id, name) {
  return { file: join(paths.output, id, name), url: `/scenes/${id}/${name}` };
}

/** Write public/scenes/<id>.html: an inert, unindexed page with one script. */
export async function writeScene({ id, title, css, body, js }) {
  await mkdir(paths.output, { recursive: true });
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex">
<title>${title}</title>
<style>${css}</style>
</head>
<body>
${body}
<script>${js}</script>
</body>
</html>
`;
  const file = join(paths.output, `${id}.html`);
  await writeFile(file, page);
  return file;
}
