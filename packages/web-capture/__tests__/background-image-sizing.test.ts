import { afterAll, expect, it } from 'vitest';
import type { Page } from 'playwright';
import type { WebImportLayerNode } from '@repo/api-contracts';
import {
  DEFAULT_CAPTURE_LIMITS,
  extractPageLayers,
  type VisualRegionRequest,
} from '../src';
import { closeBrowser, newPage } from './_chromium';
import { closeWebKit, newWebKitPage } from './_webkit';
import { playwrightTestHost } from './_playwrightHost';
import { pngPixels } from './_webviewSession';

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

it.each(engines)(
  '$name captures a stretched pixel-sized background crop as an image crop',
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
    await source.close();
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

it.each(engines)(
  '$name preserves repeated small background icons as one asset behind editable text',
  async ({ open }) => {
    const page = await open();
    try {
      const svg = encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><path d="M0 0h40v20H0z" fill="#df3"/></svg>',
      );
      await page.setContent(
        `<style>body{margin:0}.link{width:100px;height:30px;border-radius:2px;background:url("data:image/svg+xml,${svg}") no-repeat right center / 20px auto}</style><div class="link" id="first">First link</div><div class="link" id="second">Second link</div>`,
      );
      const grabs: VisualRegionRequest[] = [];
      const result = await extractPageLayers(
        playwrightTestHost(page, undefined, {
          captureVisualRegion: async (request) => {
            grabs.push(request);
            return null;
          },
        }),
        { limits: DEFAULT_CAPTURE_LIMITS },
      );
      expect(grabs).toEqual([]);
      expect(result.warnings).toEqual([]);
      const nodes = walk(result.layerTree.root);
      const cards = nodes.filter((node) =>
        ['first', 'second'].includes(node.name),
      );
      expect(cards).toHaveLength(2);
      const icons = cards.flatMap((card) =>
        card.kind === 'frame'
          ? card.children.filter((child) => child.kind === 'image')
          : [],
      );
      expect(icons).toHaveLength(2);
      for (const icon of icons)
        expect(icon.rect).toEqual({ x: 80, y: 10, width: 20, height: 10 });
      expect(icons[0]?.assetId).toBe(icons[1]?.assetId);
      expect(result.layerTree.assets).toEqual([
        {
          id: icons[0]?.assetId,
          dataUrl: expect.stringMatching(/^data:image\/png;base64,/),
        },
      ]);
      expect(
        nodes.flatMap((node) =>
          node.kind === 'text' ? [node.text.characters] : [],
        ),
      ).toEqual(['First link', 'Second link']);
    } finally {
      await page.close();
    }
  },
);

it.each(engines)(
  '$name anchors a sliced inline background at the last fragment without flattening the link',
  async ({ open }) => {
    const page = await open();
    try {
      const svg = encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><path d="M0 0h12v12H0z" fill="#11ee33"/></svg>',
      );
      await page.setContent(
        `<style>body{margin:0}p{width:125px;margin:0;font:16px/24px monospace}a{padding-right:20px;border-radius:2px;background:url("data:image/svg+xml,${svg}") no-repeat right center / 12px auto}</style><p><a id="wrapped" href="#target">one two three four five six</a></p>`,
      );
      const { box, fragments } = await page
        .locator('#wrapped')
        .evaluate((el) => ({
          box: el.getBoundingClientRect().toJSON(),
          fragments: Array.from(el.getClientRects(), (fragment) =>
            fragment.toJSON(),
          ),
        }));
      expect(fragments.length).toBeGreaterThan(1);
      const last = fragments.at(-1)!;
      const screenshot = await page.screenshot({
        type: 'png',
        clip: {
          x: Math.floor(last.right - 4),
          y: Math.floor(last.top + last.height / 2),
          width: 1,
          height: 1,
        },
      });
      const pixels = await pngPixels(
        page,
        `data:image/png;base64,${screenshot.toString('base64')}`,
      );
      expect(pixels.at(0, 0)).toEqual([17, 238, 51, 255]);
      const result = await extractPageLayers(playwrightTestHost(page), {
        limits: DEFAULT_CAPTURE_LIMITS,
      });
      const link = walk(result.layerTree.root).find(
        (node) => node.interaction?.domId === 'wrapped',
      );
      const icon =
        link?.kind === 'frame'
          ? link.children.find((child) => child.kind === 'image')
          : undefined;
      expect(icon?.rect).toMatchObject({
        x: last.right - box.left - 12,
        y: last.top - box.top + (last.height - 12) / 2,
        width: 12,
        height: 12,
      });
      expect(link?.interaction?.href).toContain('#target');
      expect(result.warnings).toEqual([]);
    } finally {
      await page.close();
    }
  },
);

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
