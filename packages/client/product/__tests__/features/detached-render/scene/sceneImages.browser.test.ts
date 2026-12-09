import { expect, it } from 'vitest';
import { parse } from '@repo/crystal-format';
import { buildRasterScene } from '@repo/design-render/rasterScene';
import { CANDIDATE_RENDER_LIMITS } from '@repo/renderer/render-core/candidateRenderLimits';
import { rasterHeaderSize } from '@repo/shared';
import { collectSceneImages } from '@/features/detached-render/scene/sceneImages';

async function encoded(
  type: string,
  width: number,
  height: number,
  noise = false,
): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  if (noise) {
    const pixels = new ImageData(width, height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] = Math.random() * 256;
      pixels.data[i + 1] = Math.random() * 256;
      pixels.data[i + 2] = Math.random() * 256;
      pixels.data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
  } else {
    context.fillStyle = '#3366cc';
    context.fillRect(0, 0, width, height);
  }
  const blob = await canvas.convertToBlob({ type });
  return new Uint8Array(await blob.arrayBuffer());
}

/** A GIF: the browser encodes none, so a minimal one-pixel file. */
const GIF = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0, 0xff, 0xff, 0xff,
  0, 0, 0, 0x21, 0xf9, 4, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2,
  0x44, 1, 0, 0x3b,
]);

async function collect(
  images: Record<string, Uint8Array>,
  bytes: number,
) {
  const body = Object.keys(images)
    .map(
      (key, index) =>
        `    <Image id="i${index}" x={0} y={${index * 200}} w={100} h={100} src="${key}" fit="fill" />`,
    )
    .join('\n');
  const parsed = parse(
    `<Crystal version="1">\n  <Page id="p1" name="Home">\n${body}\n  </Page>\n</Crystal>`,
    { mode: 'strict' },
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  const built = await buildRasterScene(parsed.doc, {
    pageId: 'p1',
    rootIds: [],
    maxNodes: 100,
  });
  if (!built.ok) throw new Error(built.detail);
  try {
    return await collectSceneImages(
      built.scene.graph,
      async (key) => images[key],
      { count: 16, bytes },
    );
  } finally {
    await built.scene.dispose();
  }
}

it('takes in every image a session would refuse, converted to fit it', async () => {
  const wide = await encoded('image/png', 9000, 4);
  const photo = await encoded('image/jpeg', 40, 30);
  const result = await collect({ gif: GIF, wide, photo }, 1 << 20);

  expect(result.missingImages).toEqual([]);
  const byId = new Map(result.images.map((image) => [image.id, image]));
  // A GIF goes in converted, a JPEG within every limit as it is.
  expect(byId.get('gif')!.mimeType).not.toBe('image/gif');
  expect(byId.get('photo')!.bytes).toEqual(photo);
  // Past the session's side: scaled to it, and named scaled.
  const scaled = byId.get('wide')!;
  expect(scaled.width).toBe(CANDIDATE_RENDER_LIMITS.maxDimension);
  expect(rasterHeaderSize(scaled.bytes)).toMatchObject({
    width: scaled.width,
    height: scaled.height,
  });
  expect(result.scaled.get('wide')).toBeCloseTo(
    CANDIDATE_RENDER_LIMITS.maxDimension / 9000,
    5,
  );
});

it('shares the input bytes between images, scaling them down to fit', async () => {
  const a = await encoded('image/png', 400, 300, true);
  const b = await encoded('image/png', 400, 300, true);
  const budget = Math.floor((a.byteLength + b.byteLength) / 4);
  const result = await collect({ a, b }, budget);

  expect(result.missingImages).toEqual([]);
  expect(result.images.map((image) => image.id).sort()).toEqual(['a', 'b']);
  const total = result.images.reduce(
    (sum, image) => sum + image.bytes.byteLength,
    0,
  );
  expect(total).toBeLessThanOrEqual(budget);
  for (const image of result.images) expect(image.width).toBeLessThan(400);
}, 30_000);
