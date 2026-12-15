/**
 * The hero's editor window: an agent building out an identity on a busy
 * canvas. The chrome is the product's own (the Layers card, tools row and zoom
 * capsule rendered from the current source, sources/hero-editor.jsx; the
 * titlebar and Agents button cut from a capture of the running editor); the
 * board is the made-up Lumen landing page in board.mjs, its imagery painted here
 * by art.mjs.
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

  // 2. The titlebar and Agents button, as the running editor draws them.
  const image = async (name, source) => {
    const { file, url } = kit.assetPath(ID, `${name}.webp`);
    await kit.webp(source, file, 92);
    return url;
  };
  const titlebar = await image('titlebar', kit.captures.titlebar);
  const agents = await image('agents', kit.captures.agents);

  // 3. The board's imagery, painted from its seeds.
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

  // 4. The page: chrome over the board; names and selection at screen scale.
  const names = BOARD.filter((entry) => entry.type === 'frame')
    .map(
      ({ id, name }) =>
        `<span class="name" data-name-of="${id}">${chrome.indicator}<span class="name-text">${name}</span></span>`,
    )
    .join('\n      ');
  const body = `<div class="window">
  <div class="bar">
    <img src="${titlebar}" width="520" height="42" alt="">
    ${kit.trafficLights.html({ active: true })}
    <img src="${agents}" width="80" height="42" alt="">
  </div>
  <div class="tray">
  <div class="canvas">
    <div class="world">
      ${withArt(BOARD.map(item).join('\n      '))}
    </div>
    <div class="screen">
      ${names}
      <div class="selection"><i></i><i></i><i></i><i></i><span class="selection-size"></span></div>
    </div>
    <div class="layers">${chrome.layers}</div>
    <div class="zoom">${chrome.zoom}</div>
    <div class="tools">${chrome.toolbar}</div>
  </div>
  </div>
</div>`;

  // 5. The product stylesheet for the classes the chrome uses, and the script.
  const productCss = await kit.productCss(body);
  const runtime = await kit.bundleBrowser(join(here, 'scene.ts'));

  return kit.writeScene({
    id: ID,
    title: 'Crystal — editor',
    css: [
      productCss,
      componentCss,
      runtime.css,
      await kit.trafficLights.css(),
      await readFile(join(here, 'hero.css'), 'utf8'),
    ].join('\n'),
    body,
    js: runtime.js,
  });
}
