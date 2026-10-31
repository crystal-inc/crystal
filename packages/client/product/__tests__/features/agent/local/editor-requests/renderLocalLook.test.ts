import { expect, it } from 'vitest';
import type { SceneRasterizerRequestV1 } from '@repo/renderer';
import { renderLocalLook } from '@/features/agent/local/editor-requests/renderLocalLook';
import {
  crystalPage,
  fakeRasterizer,
  fixedGlyphProvider,
  noFonts,
} from './_fixtures';

const request = (body: string, rootIds: string[], maxEdgePx = 500) => ({
  op: 'render' as const,
  documentId: 'doc',
  crystal: crystalPage(body),
  rootIds,
  maxEdgePx,
  maxScale: 2,
  background: '#ffffff',
});

const RED = `fill="#ff0000"`;

it('scales the picture down to fit maxEdgePx', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderLocalLook(
    request(`    <Rect id="big" x={0} y={0} w={1000} h={500} ${RED} />`, ['big']),
    { provider: fixedGlyphProvider, rasterizer, images: async () => undefined, fonts: noFonts },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.scale).toBe(0.5);
  expect(result.width).toBe(500);
  expect(result.height).toBe(250);
  expect(result.bounds).toEqual({ x: 0, y: 0, width: 1000, height: 500 });
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  // The rasterizer's viewport is in world units: it draws `width × scale` pixels.
  expect(sent.viewport).toEqual({
    scale: 0.5,
    width: 1000,
    height: 500,
    contentsOnly: false,
    background: { kind: 'solid', rgba: 0xffffffff },
    maxOutputBytes: 16 * 1024 * 1024,
  });
  expect(sent.selection).toEqual({ rootIds: ['big'] });
});

it('places each root in pixels relative to the picture', async () => {
  const { rasterizer } = fakeRasterizer();
  const result = await renderLocalLook(
    request(
      `    <Rect id="a" x={100} y={50} w={100} h={100} ${RED} />
    <Rect id="b" x={400} y={250} w={100} h={100} ${RED} />`,
      ['a', 'b'],
    ),
    { provider: fixedGlyphProvider, rasterizer, images: async () => undefined, fonts: noFonts },
  );
  if (!result.ok) throw new Error(result.detail);
  // Bounds 100..500 × 50..350: the longer edge is 400, under the 2× cap at 500 px → 1.25.
  expect(result.scale).toBe(1.25);
  expect(result.bounds).toEqual({ x: 100, y: 50, width: 400, height: 300 });
  expect(result.roots).toEqual([
    {
      id: 'a',
      bounds: { x: 100, y: 50, width: 100, height: 100 },
      pixels: { x: 0, y: 0, width: 125, height: 125 },
    },
    {
      id: 'b',
      bounds: { x: 400, y: 250, width: 100, height: 100 },
      pixels: { x: 375, y: 250, width: 125, height: 125 },
    },
  ]);
  expect(result.pngBase64.length).toBeGreaterThan(0);
});

it('a rasterizer failure answers render-failed', async () => {
  const rasterizer = {
    rasterize: async () => ({
      ok: false as const,
      failures: [{ kind: 'cancelled' as const, message: 'no surface' }],
    }),
  };
  const result = await renderLocalLook(
    request(`    <Rect id="a" x={0} y={0} w={10} h={10} ${RED} />`, ['a']),
    { provider: fixedGlyphProvider, rasterizer, images: async () => undefined, fonts: noFonts },
  );
  expect(result).toMatchObject({ op: 'render', ok: false, reason: 'render-failed' });
  if (result.ok) throw new Error('expected a failure');
  expect(result.detail).toContain('no surface');
});

it('an image the document cannot load is listed and the render goes on', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderLocalLook(
    request(
      `    <Frame id="f" x={0} y={0} w={100} h={100} ${RED}>
      <Image id="img" x={0} y={0} w={50} h={50} src="missing-key" />
    </Frame>`,
      ['f'],
    ),
    { provider: fixedGlyphProvider, rasterizer, images: async () => undefined, fonts: noFonts },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.missingImages).toEqual(['missing-key']);
  expect(rasterize).toHaveBeenCalledTimes(1);
});
