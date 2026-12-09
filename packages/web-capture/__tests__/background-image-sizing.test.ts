import { afterAll, expect, it } from 'vitest';
import type { Page } from 'playwright';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { createNode } from '@repo/engine/nodes';
import { serializeNodesToHtml } from '@repo/engine/html-export';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  DEFAULT_CAPTURE_LIMITS,
  extractPageLayers,
  type VisualRegionRequest,
} from '../src';
import { closeBrowser, newPage } from './_chromium';
import { closeWebKit, newWebKitPage } from './_webkit';
import { playwrightTestHost } from './_playwrightHost';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});

const engines = [
  { name: 'Chromium', open: newPage },
  { name: 'WebKit', open: newWebKitPage },
];
const walk = (node: WebImportLayerNode): WebImportLayerNode[] => [
  node,
  ...(node.kind === 'frame' ? node.children.flatMap(walk) : []),
];
async function image(page: Page): Promise<string> {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    const context = canvas.getContext('2d')!;
    for (let row = 0; row < 4; row++)
      for (let column = 0; column < 4; column++) {
        context.fillStyle = `rgb(${column * 60},${row * 60},${(row + column) * 30})`;
        context.fillRect(column * 100, row * 50, 100, 50);
      }
    return canvas.toDataURL();
  });
}
async function pixel(page: Page, png: Buffer): Promise<number[]> {
  return page.evaluate(async (base64) => {
    const bitmap = new Image();
    bitmap.src = `data:image/png;base64,${base64}`;
    await bitmap.decode();
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    return Array.from(context.getImageData(20, 20, 1, 1).data);
  }, png.toString('base64'));
}

it.each(engines)(
  '$name preserves a stretched pixel-sized background crop through native image paint',
  async ({ open }) => {
    const source = await open();
    const data = await image(source);
    await source.setContent(
      `<body style="margin:0"><div id="card" style="width:100px;height:50px;background-image:url('${data}');background-size:400px 400px;background-position:-100px -200px;background-repeat:no-repeat"></div></body>`,
    );
    const out = await extractPageLayers(playwrightTestHost(source), {
      limits: DEFAULT_CAPTURE_LIMITS,
    });
    const card = walk(out.layerTree.root).find((node) =>
      node.fills.some((fill) => fill.type === 'image'),
    )!;
    const fill = card.fills.find((fill) => fill.type === 'image')!;
    expect(fill).toMatchObject({
      scaleMode: 'crop',
      cropTransform: [0.25, 0, 0.25, 0, 0.125, 0.5],
    });
    expect(out.warnings).toEqual([]);
    if (fill.type !== 'image') throw new Error('Expected captured image fill');
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      fills: {
        fills: [
          {
            visible: true,
            opacity: 1,
            paint: {
              type: 'image',
              imageHash: fill.assetId,
              scaleMode: fill.scaleMode ?? 'fill',
              cropTransform: fill.cropTransform,
            },
          },
        ],
      },
    });
    graph.addNode(node);
    const native = serializeNodesToHtml(graph, [node.id], {
      resources: { image: () => data },
    });
    if (!native.ok) throw new Error('Native image export failed');
    const target = await open();
    await target.setContent(native.html);
    const sourcePixel = await pixel(
      source,
      await source.locator('#card').screenshot(),
    );
    expect(sourcePixel).toEqual([60, 120, 90, 255]);
    expect(
      await pixel(
        target,
        await target.screenshot({
          clip: { x: 0, y: 0, width: 100, height: 50 },
        }),
      ),
    ).toEqual(sourcePixel);
    await source.close();
    await target.close();
  },
);

it.each(engines)(
  '$name preserves explicit background pixel sizing under a scaled ancestor',
  async ({ open }) => {
    const page = await open();
    const data = await image(page);
    await page.setContent(
      `<body style="margin:0"><div style="transform:scale(.5);transform-origin:0 0"><div style="width:200px;height:100px;background-image:url('${data}');background-size:800px 400px;background-position:-200px -200px"></div></div></body>`,
    );
    const out = await extractPageLayers(playwrightTestHost(page), {
      limits: DEFAULT_CAPTURE_LIMITS,
    });
    const card = walk(out.layerTree.root).find((node) =>
      node.fills.some((fill) => fill.type === 'image'),
    )!;
    expect(card.rect).toMatchObject({ width: 100, height: 50 });
    expect(card.fills[0]).toMatchObject({
      scaleMode: 'crop',
      cropTransform: [0.25, 0, 0.25, 0, 0.25, 0.5],
    });
    await page.close();
  },
);

it('maps every explicit image layer using its own size and position', async () => {
  const page = await newPage();
  const data = await image(page);
  await page.setContent(
    `<body><div style="width:100px;height:50px;background-image:url('${data}'),linear-gradient(red,blue),url('${data}');background-size:400px 200px,auto,200px 100px;background-position:-100px -100px,0% 0%,50% 100%"></div></body>`,
  );
  const out = await extractPageLayers(playwrightTestHost(page), {
    limits: DEFAULT_CAPTURE_LIMITS,
  });
  const card = walk(out.layerTree.root).find(
    (node) => node.fills.length === 3,
  )!;
  expect(card.fills.filter((fill) => fill.type === 'image')).toEqual([
    expect.objectContaining({
      scaleMode: 'crop',
      cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.5],
    }),
    expect.objectContaining({
      scaleMode: 'crop',
      cropTransform: [0.25, 0, 0.25, 0, 0.25, 0.5],
    }),
  ]);
  expect(out.warnings).toEqual([]);
  await page.close();
});

it('keeps cover, contain and default background sizing semantics', async () => {
  const page = await newPage();
  const data = await image(page);
  await page.setContent(
    `<body>${['cover', 'contain', 'auto'].map((size) => `<div style="width:100px;height:100px;background-image:url('${data}');background-size:${size}"></div>`).join('')}</body>`,
  );
  const out = await extractPageLayers(
    playwrightTestHost(page, undefined, {
      imageSize: async () => ({ width: 400, height: 200 }),
    }),
    { limits: DEFAULT_CAPTURE_LIMITS },
  );
  const fills = walk(out.layerTree.root)
    .flatMap((node) => node.fills)
    .filter((fill) => fill.type === 'image');
  expect(fills).toEqual([
    expect.objectContaining({
      scaleMode: 'crop',
      cropTransform: [0.5, 0, 0, 0, 1, 0],
    }),
    expect.objectContaining({ scaleMode: 'fit' }),
    expect.objectContaining({ scaleMode: 'fill' }),
  ]);
  expect(out.warnings).toEqual([]);
  await page.close();
});

it('rasterizes unrepresentable multilayer backgrounds and keeps each foreground editable', async () => {
  const page = await newPage();
  try {
    const data = await image(page);
    const examples = [
      { id: 'pixels', size: '400px 200px', text: 'Pixel text' },
      { id: 'percent', size: '50% auto', text: 'Percent text' },
    ];
    await page.setContent(
      `<body>${examples
        .map(
          ({ id, size, text }) => `
      <div id="${id}" style="width:100px;height:50px;background-image:url('${data}'),linear-gradient(red,blue);background-size:${size},auto;background-position:20px 10px,0% 0%">
        <span>${text}</span>
      </div>`,
        )
        .join('')}</body>`,
    );
    const regions: VisualRegionRequest[] = [];
    const out = await extractPageLayers(
      playwrightTestHost(page, undefined, {
        captureVisualRegion: async (request) => {
          regions.push(request);
          return data;
        },
      }),
      { limits: DEFAULT_CAPTURE_LIMITS },
    );
    expect(regions).toHaveLength(examples.length);
    expect(out.warnings).toHaveLength(examples.length);
    const text = walk(out.layerTree.root)
      .flatMap((node) => (node.kind === 'text' ? [node.text.characters] : []))
      .join(' ');
    for (const example of examples) {
      expect(regions).toContainEqual(
        expect.objectContaining({
          backgroundOnly: true,
          layer: expect.objectContaining({ name: example.id }),
        }),
      );
      expect(out.warnings).toContainEqual(
        expect.objectContaining({
          code: 'STYLE_UNSUPPORTED',
          message:
            'Background paint imported as pixels; foreground layers stay editable',
          path: [example.id],
        }),
      );
      expect(text).toContain(example.text);
    }
  } finally {
    await page.close();
  }
});
