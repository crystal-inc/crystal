import type { Page } from 'playwright';
import { afterAll, describe, expect, it } from 'vitest';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { DEFAULT_CAPTURE_LIMITS, extractPageLayers } from '../src';
import { closeBrowser, openPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';
import { closeWebKit, openWebKitPage } from './_webkit';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});

const ENGINES: [string, (html: string) => Promise<Page>][] = [
  ['Chromium', openPage],
  ['WebKit', openWebKitPage],
];

const DOWN =
  'linear-gradient(to bottom, transparent, #000 16px, #000 calc(100% - 16px), transparent)';
const ACROSS =
  'linear-gradient(to right, transparent, #000 0px, #000 calc(100% - 16px), transparent)';

/** A 120×90 box whose rows run past its bottom and whose wide row runs past its right. */
const box = (style: string) =>
  `<body style="margin:0"><div id="box" style="width:120px;height:90px;${style}">
    ${[1, 2, 3, 4, 5].map((n) => `<div style="height:30px">Row ${n}</div>`).join('')}
    <div style="width:400px;height:10px"></div></div></body>`;

async function capture(page: Page) {
  const out = await extractPageLayers(playwrightTestHost(page), {
    limits: DEFAULT_CAPTURE_LIMITS,
  });
  const nodes: WebImportLayerNode[] = [];
  const visit = (node: WebImportLayerNode) => {
    nodes.push(node);
    if (node.kind === 'frame') node.children.forEach(visit);
  };
  visit(out.layerTree.root);
  return {
    texts: nodes.flatMap((node) =>
      node.kind === 'text' ? [node.text.characters.trim()] : [],
    ),
    images: nodes.filter((node) => node.kind === 'image').length,
    frames: nodes.filter((node) => node.kind === 'frame'),
    warnings: out.warnings.map((warning) => warning.message),
  };
}

describe.each(ENGINES)('a mask on a scrolling box in %s', (_engine, open) => {
  it.each([
    ['down a list', `overflow-y:auto;mask-image:${DOWN}`],
    ['across a tab strip', `overflow-x:auto;mask-image:${ACROSS}`],
    [
      'towards the top',
      'overflow-y:scroll;mask-image:linear-gradient(0deg, #000 80%, transparent)',
    ],
  ])('that only fades it %s leaves its layers editable', async (_, style) => {
    const { texts, images, frames, warnings } = await capture(
      await open(box(style)),
    );
    expect(texts).toEqual(expect.arrayContaining(['Row 1', 'Row 2', 'Row 3']));
    expect(images).toBe(0);
    expect(
      frames.some(
        (frame) =>
          frame.rect.width === 120 &&
          frame.rect.height === 90 &&
          frame.clipsContent,
      ),
    ).toBe(true);
    expect(warnings).toEqual([
      'Scroll edge fade left out; the content it fades stays editable',
    ]);
  });

  it.each([
    ['a box that does not scroll', `overflow:hidden;mask-image:${DOWN}`],
    [
      'a fade across the direction it scrolls',
      `overflow-y:auto;overflow-x:hidden;mask-image:${ACROSS}`,
    ],
    [
      'a shape',
      'overflow:auto;mask-image:radial-gradient(#000 40%, transparent)',
    ],
    [
      'a diagonal',
      'overflow:auto;mask-image:linear-gradient(45deg, #000, transparent)',
    ],
    [
      'several masks',
      `overflow:auto;mask-image:${DOWN},radial-gradient(#000, transparent)`,
    ],
    [
      'an even translucency',
      'overflow:auto;mask-image:linear-gradient(rgba(0,0,0,.5), rgba(0,0,0,.5))',
    ],
    [
      'a mask smaller than the box',
      `overflow:auto;mask-image:${DOWN};mask-size:100% 40px;mask-repeat:no-repeat`,
    ],
  ])('stays pixels for %s', async (_, style) => {
    const { texts, images, warnings } = await capture(await open(box(style)));
    expect(texts).toEqual([]);
    expect(images).toBe(1);
    expect(warnings).toContain(
      'CSS filter, mask, clipping path or transform imported as pixels; this region remains a separate image layer',
    );
  });
});
