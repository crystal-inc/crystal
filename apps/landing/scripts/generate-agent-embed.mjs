/** Render the product's real chat components into the existing editor snapshot.
 * Run from the repository root: node apps/landing/scripts/generate-agent-embed.mjs
 * No agent service, credentials, or product runtime ships with the landing page.
 */
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdtemp, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const landing = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(landing, '../..');
const require = createRequire(join(landing, 'package.json'));
const rootRequire = createRequire(join(root, 'package.json'));
const { build } = createRequire(rootRequire.resolve('tsx'))('esbuild');
const { compile } = createRequire(require.resolve('@tailwindcss/postcss'))(
  '@tailwindcss/node',
);
const { JSDOM, VirtualConsole } = require('jsdom');
const installedRoot = dirname(await realpath(join(root, 'node_modules')));
const temporary = await mkdtemp(join(tmpdir(), 'crystal-agent-embed-'));
try {
  const bundle = join(temporary, 'panel.cjs');
  const buildOptions = {
    entryPoints: [join(landing, 'scripts/snapshots/agent-panel.jsx')],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    alias: {
      '@': join(root, 'packages/client/product/src'),
      react: dirname(require.resolve('react/package.json')),
      'react-dom': dirname(require.resolve('react-dom/package.json')),
      '@repo/ui-kit': join(root, 'packages/client/ui-kit/src'),
      '@repo/shared': join(root, 'packages/shared/src'),
    },
    loader: { '.css': 'empty' },
    nodePaths: [
      join(root, 'packages/client/product/node_modules'),
      join(root, 'packages/client/ui-kit/node_modules'),
      join(root, 'node_modules'),
      join(installedRoot, 'packages/client/product/node_modules'),
      join(installedRoot, 'packages/client/ui-kit/node_modules'),
    ],
  };
  await build(buildOptions);
  const panelHtml = execFileSync(process.execPath, [bundle], {
    encoding: 'utf8',
  });
  const dom = new JSDOM(
    await readFile(join(landing, 'public/editor-embed.html'), 'utf8'),
    { virtualConsole: new VirtualConsole() },
  );
  const doc = dom.window.document;
  const panel = doc.createElement('div');
  panel.innerHTML = panelHtml;
  const title = panel.firstElementChild;
  title.style.width = '420px';
  title.style.flexShrink = '0';
  title.style.position = 'relative';
  title.style.background = 'var(--app-surface-bg)';
  doc.querySelector('.window-drag-region-content').prepend(title);
  doc.querySelector('[data-editor-canvas-titlebar] > div').style.marginLeft =
    '0';
  const conversation = panel.firstElementChild;
  conversation.style.width = '420px';
  conversation.style.flexShrink = '0';
  conversation.dataset.landingAgent = '';
  doc.querySelector('[data-work-surface-frame]').before(conversation);
  const stylesPath = join(root, 'packages/client/product/src/styles');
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
  const classes = [...doc.querySelectorAll('[class]')].flatMap((el) =>
    el.getAttribute('class').split(/\s+/),
  );
  const css = compiler.build(classes);
  const style = doc.createElement('style');
  style.textContent =
    css +
    (await readFile(
      join(stylesPath, '../shared/components/ActivityDot.css'),
      'utf8',
    )) +
    (await readFile(
      join(stylesPath, '../features/editor/ai-chat/AiChatTranscript.css'),
      'utf8',
    )) +
    (await readFile(
      join(stylesPath, '../features/editor/ai-chat/AiChatMessageContent.css'),
      'utf8',
    ));
  doc.head.append(style);
  await writeFile(
    join(landing, 'public/editor-agent-embed.html'),
    dom.serialize(),
  );
  console.log('Generated agent snapshot from the real product components.');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
