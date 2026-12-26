/**
 * The hero's editor window: an agent building out an identity on a busy
 * canvas. The chrome is the product's own (the window, kit/chrome/window.jsx;
 * the Layers card and tools row, sources/hero-editor.jsx); the board is the
 * made-up Lumen landing page in board.mjs, its imagery painted here by art.mjs.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { paint } from './art.mjs';
import { ART, BOARD } from './board.mjs';

const ID = 'hero-editor';
const here = dirname(fileURLToPath(import.meta.url));

const attribute = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;');

function item({ id, name, type, box, start, built, html }) {
  const [x, y, width, height] = box;
  const timing =
    start === undefined ? '' : ` data-start="${start}" data-built="${built}"`;
  return `<div class="item" data-item="${id}" data-name="${attribute(name)}" data-type="${type}"${timing} style="left: ${x}px; top: ${y}px; width: ${width}px; height: ${height}px">${html}</div>`;
}

export default async function build(kit) {
  // 1. The chrome, rendered by the product's components.
  const { data: chrome, css: componentCss } = await kit.renderProduct(
    join(here, 'sources/hero-editor.jsx'),
  );

  // 2. The board's imagery, painted from its seeds.
  const art = {};
  for (const [name, recipe] of Object.entries(ART)) {
    const { file, url } = kit.assetPath(ID, `art-${name}.webp`);
    const raw = { width: recipe.width, height: recipe.height, channels: 3 };
    await kit.webp({ buffer: paint(recipe), raw }, file, 82);
    art[name] = url;
  }
  const withArt = (html) =>
    html.replaceAll(/\{\{art:([\w-]+)\}\}/g, (_, name) => {
      if (!art[name]) throw new Error(`The hero board has no art ${name}`);
      return art[name];
    });

  // 3. The page: chrome over the board; names at screen scale.
  const names = BOARD.filter((entry) => entry.type === 'frame')
    .map(
      ({ id, name }) =>
        `<span class="name" data-name-of="${id}">${chrome.indicator}<span class="name-text">${name}</span></span>`,
    )
    .join('\n          ');
  const body = kit.editorWindow.html({
    parts: chrome.window,
    active: true,
    canvas: `<div class="world">
          ${withArt(BOARD.map(item).join('\n          '))}
        </div>
        <div class="screen">
          ${names}
        </div>
        <div class="layers">${chrome.layers}</div>
        <div class="cards">${chrome.window.canvasCard}</div>
        <div class="tools">${chrome.toolbar}</div>`,
  });

  // 4. The product stylesheet for the classes the chrome uses, and the script.
  const productCss = await kit.productCss(body);
  const runtime = await kit.bundleBrowser(join(here, 'scene.ts'));

  return kit.writeScene({
    id: ID,
    title: 'Crystal — editor',
    css: [
      productCss,
      componentCss,
      runtime.css,
      await kit.editorWindow.css(),
      await readFile(join(here, 'hero.css'), 'utf8'),
    ].join('\n'),
    body,
    js: runtime.js,
  });
}
