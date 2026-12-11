/**
 * The agent building a page in the editor, without the chat: Layers on the
 * left and the Properties panel on the right, as the editor draws them. The
 * chrome is the product's own (sources/agent-build.jsx); the Layers tree and
 * the Properties panel are the product's too, rendered with a real document
 * opened from the design's .crystal text, the format the agent writes
 * (sources/panels.capture.tsx); the canvas is Crystal's export of the design,
 * the one the agent-turn scene builds; the titlebar is cut from a capture of
 * the running editor.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = 'agent-build';
const here = dirname(fileURLToPath(import.meta.url));
const sources = join(here, 'sources');
const SLOT = '{{content}}';

/**
 * The agent's edits, in order (build.ts: BAND_FOOT): the page and its nav,
 * then the hero, then the plans. Each names the layers it has not written
 * yet; after the first, the designer opens the page's frame.
 */
const EDITS = [
  { missing: ['hero', 'plans'], open: ['Pricing — Lumen'] },
  { missing: ['plans'] },
  { missing: [] },
];

export default async function build(kit) {
  // 1. The chrome, rendered by the product's components.
  const { data: chrome, css: componentCss } = await kit.renderProduct(
    join(sources, 'agent-build.jsx'),
  );

  // 2. The Layers tree after each edit and with the Pro card selected, and
  //    that card's Properties, from a real document of the design.
  const panels = await kit.renderInEditor(join(sources, 'panels.capture.tsx'), {
    design: join(sources, 'pricing-lumen.crystal.txt'),
    edits: JSON.stringify(EDITS),
    select: 'plans.pro',
  });

  // 3. Images: the titlebar and Agents button, and the design's export.
  const image = async (name, source, quality) => {
    const { file, url } = kit.assetPath(ID, `${name}.webp`);
    await kit.webp(source, file, quality);
    return url;
  };
  const titlebar = await image('titlebar', kit.captures.titlebar, 92);
  const agents = await image('agents', kit.captures.agents, 92);
  const design = await image(
    'design',
    join(here, '../agent-turn/sources/pricing-lumen@2x.png'),
    90,
  );

  const parts = [0, 1, 2]
    .map(
      (band) =>
        `<img class="design-part" style="--band: ${band}" src="${design}" width="1280" height="775" alt="">`,
    )
    .join('\n            ');
  const trees = [
    ...panels.edits.map(
      (tree, edit) => `<div class="tree" data-tree="${edit}">${tree}</div>`,
    ),
    `<div class="tree" data-tree="selected">${panels.selected}</div>`,
  ].join('\n        ');
  const body = `<div class="window">
  <div class="bar">
    <img src="${titlebar}" width="520" height="42" alt="">
    <img src="${agents}" width="80" height="42" alt="">
  </div>
  <div class="tray">
    <div class="canvas">
      <div class="design">
        <span class="design-label"><span class="design-label-indicator">${chrome.indicator}</span>Pricing — Lumen</span>
        <div class="design-art">
          <div class="design-frame">
            ${parts}
          </div>
          <div class="selection" data-selection="plans.pro"><i></i><i></i><i></i><i></i><span class="selection-size">373 × 337</span></div>
        </div>
      </div>
      <div class="layers">${chrome.layers.replace(SLOT, trees)}</div>
      <div class="inspector">${chrome.properties.replace(SLOT, panels.properties)}</div>
      <div class="tools">${chrome.toolbar}</div>
    </div>
  </div>
</div>`;

  // 4. The product stylesheet for the classes used, and the script.
  const productCss = await kit.productCss(body);
  const runtime = await kit.bundleBrowser(join(here, 'scene.ts'));

  return kit.writeScene({
    id: ID,
    title: 'Crystal — agent build',
    css: [
      productCss,
      componentCss,
      runtime.css,
      await readFile(join(here, 'agent-build.css'), 'utf8'),
    ].join('\n'),
    body,
    js: runtime.js,
  });
}
