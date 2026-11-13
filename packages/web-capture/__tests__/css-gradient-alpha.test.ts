import { afterAll, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { createNode } from '@repo/engine/nodes';
import { serializeNodesToHtml } from '@repo/engine/html-export';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { parseBackground, parseColor } from '../src/css-paints';
import { closeBrowser, newPage } from './_chromium';
import { closeWebKit, newWebKitPage } from './_webkit';

const fade =
  'linear-gradient(to top in oklab, rgb(250,250,250) 0%, rgba(0,0,0,0) 100%)';
const white = { r: 250 / 255, g: 250 / 255, b: 250 / 255 };

function gradient(css: string, width = 160, height = 160) {
  const parsed = parseBackground(css, 'auto', width, height);
  expect(parsed.unsupported).toEqual([]);
  const fill = parsed.fills[0];
  if (fill?.type !== 'linear-gradient' && fill?.type !== 'radial-gradient')
    throw new Error('Expected editable gradient');
  return fill;
}

afterAll(async () => {
  await Promise.all([closeBrowser(), closeWebKit()]);
});

it('imports an opaque-to-transparent CSS fade without adding the invisible black color to the ramp', () => {
  expect(gradient(fade).stops).toEqual([
    { position: 0, color: { ...white, a: 1 } },
    { position: 1, color: { ...white, a: 0 } },
  ]);
});

it('preserves the color of a partially opaque neighbor at a leading transparent endpoint', () => {
  const color = { r: 16 / 255, g: 32 / 255, b: 48 / 255 };
  expect(
    gradient(
      'linear-gradient(to right, transparent 10%, rgba(16,32,48,.4) 90%)',
    ).stops,
  ).toEqual([
    { position: 0.1, color: { ...color, a: 0 } },
    { position: 0.9, color: { ...color, a: 0.4 } },
  ]);
  expect(
    gradient('radial-gradient(circle, rgba(16,32,48,.4), transparent)')
      .stops[1]!.color,
  ).toEqual({ ...color, a: 0 });
});

it('keeps interior transparent stops, opaque colors and all-transparent ramps authored by the source', () => {
  expect(
    gradient('linear-gradient(to right, red, transparent 50%, blue)').stops.map(
      (stop) => stop.color,
    ),
  ).toEqual([
    { r: 1, g: 0, b: 0, a: 1 },
    { r: 0, g: 0, b: 0, a: 0 },
    { r: 0, g: 0, b: 1, a: 1 },
  ]);
  expect(
    gradient(
      'linear-gradient(to right, rgba(255,0,0,0), rgba(0,0,255,0))',
    ).stops.map((stop) => stop.color),
  ).toEqual([
    { r: 1, g: 0, b: 0, a: 0 },
    { r: 0, g: 0, b: 1, a: 0 },
  ]);
  expect(parseColor('rgba(250,250,250,0)')).toEqual({ ...white, a: 0 });
});

it('retains hard-stop positions and unsupported interpolation diagnostics', () => {
  expect(
    gradient(
      'linear-gradient(to right, rgba(255,255,255,.16) 1px, transparent 1px)',
      200,
    ).stops,
  ).toEqual([
    { position: 0.005, color: { r: 1, g: 1, b: 1, a: 0.16 } },
    { position: 0.005, color: { r: 1, g: 1, b: 1, a: 0 } },
  ]);
  for (const css of [
    'linear-gradient(to right, red, 40%, blue)',
    'linear-gradient(in hsl shorter hue, red, blue)',
  ]) {
    expect(parseBackground(css, 'auto', 160, 160)).toMatchObject({
      fills: [],
      unsupported: [css],
    });
  }
});

it.each([
  { engine: 'Chromium', open: newPage },
  { engine: 'WebKit', open: newWebKitPage },
])(
  'matches canonical Chromium CSS and direct sRGB CSS for all three captured fades in HTML preview ($engine)',
  async ({ open }) => {
    const cases = [
      { sourceKey: 255, width: 921.328125 },
      { sourceKey: 273, width: 921.34375 },
      { sourceKey: 291, width: 921.328125 },
    ];
    const width = Math.ceil(
      cases.reduce((sum, scenario) => sum + scenario.width, 0),
    );
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', {
      transform: { x: 0, y: 0, width, height: 320 },
      fills: {
        fills: [
          {
            paint: {
              type: 'solid',
              color: { r: 32 / 255, g: 80 / 255, b: 128 / 255, a: 1 },
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    graph.addNode(root);
    let left = 0;
    const positions = cases.map((scenario) => {
      const fill = gradient(fade, scenario.width, 160);
      const node = createNode('rect', {
        transform: { x: left, y: 160, width: scenario.width, height: 160 },
        fills: {
          fills: [
            {
              paint: {
                ...fill,
                stops: fill.stops.map((stop, index) => ({
                  ...stop,
                  id: `stop-${index}`,
                })),
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
      });
      graph.addNode(node, root.id);
      const result = { ...scenario, left };
      left += scenario.width;
      return result;
    });
    const exported = serializeNodesToHtml(graph, [root.id]);
    if (!exported.ok) throw new Error(exported.error.kind);
    const htmlWithSource = (css: string) =>
      exported.html.replace(
        '</body>',
        `${positions
          .map(
            (scenario) =>
              `<div style="position:absolute;left:${scenario.left}px;top:0;width:${scenario.width}px;height:160px;background-image:${css}"></div>`,
          )
          .join('')}</body>`,
      );
    const readSamples = async (page: Page) => {
      const png = await page.screenshot();
      return page.evaluate(
        async ({ base64, positions }) => {
          const image = new Image();
          image.src = `data:image/png;base64,${base64}`;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0);
          return positions.map((scenario) => ({
            sourceKey: scenario.sourceKey,
            samples: [0.2, 0.5, 0.8].flatMap((x) =>
              [20, 80, 140].map((y) => {
                const at = Math.floor(scenario.left + scenario.width * x);
                return {
                  source: Array.from(context.getImageData(at, y, 1, 1).data),
                  focus: Array.from(
                    context.getImageData(at, y + 160, 1, 1).data,
                  ),
                };
              }),
            ),
          }));
        },
        { base64: png.toString('base64'), positions },
      );
    };
    const canonical = await newPage({ width, height: 320 });
    const page = await open({ width, height: 320 });
    try {
      await canonical.setContent(htmlWithSource(fade));
      // The capture source is Chromium. Plain sRGB also checks direct CSS
      // parity in each target without relying on its Oklab implementation.
      await page.setContent(htmlWithSource(fade.replace(' in oklab', '')));
      const source = await readSamples(canonical);
      const target = await readSamples(page);
      for (const [index, comparison] of target.entries())
        for (const [sampleIndex, sample] of comparison.samples.entries()) {
          const canonicalSource = source[index]!.samples[sampleIndex]!.source;
          for (const [label, oracle] of [
            ['canonical Chromium CSS', canonicalSource],
            ['direct sRGB CSS', sample.source],
          ] as const)
            expect(
              Math.max(
                ...sample.focus.map((value, channel) =>
                  Math.abs(value - oracle[channel]!),
                ),
              ),
              `source ${comparison.sourceKey}, sample ${sampleIndex}, ${label}`,
            ).toBeLessThanOrEqual(2);
        }
    } finally {
      await Promise.all([canonical.close(), page.close()]);
    }
  },
);
