import { expect, it } from 'vitest';
import { parse } from '@repo/crystal-format';
import { buildRasterScene } from '@repo/design-render/rasterScene';
import {
  preflightSceneRasterizerRequest,
  type SceneRasterizerRequestV1,
} from '@repo/renderer';
import {
  collectLookImages,
  renderLocalLook,
} from '@/features/agent/local/editor-requests/renderLocalLook';
import {
  crystalPage,
  fakeRasterizer,
  fixedGlyphProvider,
  noFonts,
  TWO_BY_TWO_PNG,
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
      failures: [
        {
          kind: 'operation-failed' as const,
          operation: 'create-session' as const,
          code: 'host-unavailable' as const,
          rootId: null,
          message: 'no surface',
        },
      ],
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

it('a rasterizer that ran out of time answers timeout', async () => {
  for (const failed of [
    { kind: 'cancelled' as const, message: 'Scene rasterizer request was cancelled' },
    {
      kind: 'operation-failed' as const,
      operation: 'export-root' as const,
      code: 'deadline-exceeded' as const,
      rootId: 'a',
      message: 'Scene rasterizer request exceeded its wall-time budget',
    },
  ]) {
    const result = await renderLocalLook(
      request(`    <Rect id="a" x={0} y={0} w={10} h={10} ${RED} />`, ['a']),
      {
        provider: fixedGlyphProvider,
        rasterizer: { rasterize: async () => ({ ok: false as const, failures: [failed] }) },
        images: async () => undefined,
        fonts: noFonts,
      },
    );
    expect(result).toMatchObject({ ok: false, reason: 'timeout' });
  }
});

it('a tall page drawn small reaches the rasterizer with a viewport it admits', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderLocalLook(
    request(`    <Frame id="page" x={0} y={0} w={1440} h={9000} ${RED} />`, ['page'], 2000),
    { provider: fixedGlyphProvider, rasterizer, images: async () => undefined, fonts: noFonts },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.height).toBe(2000);
  expect(result.width).toBe(320);
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(preflightSceneRasterizerRequest(sent)).toMatchObject({ ok: true });
});

it('carries the component set an instance renders in the snapshot, but draws only the request', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderLocalLook(
    request(
      `    <ComponentSet id="set" x={500} y={0} w={200} h={200} fill={[]} defaultVariant="v" axes={[]}>
      <Variant id="v" x={0} y={0} w={200} h={200} variant={{}} ${RED} />
    </ComponentSet>
    <Frame id="card" x={0} y={0} w={300} h={300} ${RED}>
      <Instance id="inst" x={10} y={10} w={200} h={200} of="v" ofSet="set" />
    </Frame>`,
      ['card'],
    ),
    { provider: fixedGlyphProvider, rasterizer, images: async () => undefined, fonts: noFonts },
  );
  if (!result.ok) throw new Error(result.detail);
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(sent.materialization.snapshot.rootIds).toEqual(['card', 'set']);
  expect(sent.materialization.snapshot.nodes.map((node) => node.id)).toContain('v');
  expect(sent.selection).toEqual({ rootIds: ['card'] });
});

it('a resource the bundle refuses answers render-failed instead of throwing', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderLocalLook(
    request(`    <Rect id="a" x={0} y={0} w={10} h={10} ${RED} />`, ['a']),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: {
        ...noFonts,
        fallbacks: () => [
          { family: 'Broken', weight: -1, italic: false, bytes: new Uint8Array([0]), hash: '00', isFallback: true },
        ],
      },
    },
  );
  expect(result).toMatchObject({ op: 'render', ok: false, reason: 'render-failed' });
  expect(rasterize).not.toHaveBeenCalled();
});

it('images past the rasterizer budget are listed missing, not fatal', async () => {
  const parsed = parse(
    crystalPage(`    <Frame id="f" x={0} y={0} w={100} h={100}>
      <Image id="one" x={0} y={0} w={10} h={10} src="first" />
      <Image id="two" x={20} y={0} w={10} h={10} src="second" />
    </Frame>`),
    { mode: 'strict' },
  );
  const built = await buildRasterScene(parsed.doc, { rootIds: ['f'], maxNodes: 100 });
  if (!built.ok) throw new Error(built.detail);
  try {
    const collected = await collectLookImages(
      built.scene.graph,
      async () => TWO_BY_TWO_PNG,
      { count: 10, bytes: TWO_BY_TWO_PNG.byteLength },
    );
    expect(collected.images.map((image) => image.id)).toEqual(['first']);
    expect(collected.missingImages).toEqual(['second']);
  } finally {
    await built.scene.dispose();
  }
});

it('renders the real search thumbnail grid with request-owned image bytes', async () => {
  const { thumbnailGridDocument, THUMBNAIL_GRID_ROOT_ID } =
    await import('../../../../../../../../apps/server/src/features/design-tools/application/assets/thumbnail-grid');
  const { print } = await import('@repo/crystal-format');
  const { computeImageHash } = await import('@repo/shared');
  const thumbnailBytes = TWO_BY_TWO_PNG;
  const key = computeImageHash(thumbnailBytes);
  const grid = thumbnailGridDocument([{ index: 1, hash: key }]);
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderLocalLook(
    {
      ...request('', [THUMBNAIL_GRID_ROOT_ID]),
      crystal: print(grid),
      images: [{ key, base64: Buffer.from(thumbnailBytes).toString('base64') }],
    },
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  const resources = (rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1)
    .materialization.resources.images;
  expect(resources[0]!.id).toBe(computeImageHash(thumbnailBytes));
  expect(result.missingImages).toEqual([]);
  expect(result.width).toBeGreaterThan(0);
  expect(print(grid)).toContain('label-1');
});

it.each(['synthetic-resolver-key', 'a'.repeat(40)])(
  'preserves supplied resource key %s',
  async (key) => {
    const { rasterizer, rasterize } = fakeRasterizer();
    const result = await renderLocalLook(
      {
        ...request(
          `<Image id="img" x={0} y={0} w={50} h={50} src="${key}" />`,
          ['img'],
        ),
        images: [
          { key, base64: Buffer.from(TWO_BY_TWO_PNG).toString('base64') },
        ],
      },
      {
        provider: fixedGlyphProvider,
        rasterizer,
        images: async () => undefined,
        fonts: noFonts,
      },
    );
    if (!result.ok) throw new Error(result.detail);
    expect(result.missingImages).toEqual([]);
    expect(
      (rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1).materialization
        .resources.images[0]!.id,
    ).toBe(key);
  },
);

it.each(['duplicate', 'unreferenced', 'checksum'])(
  'rejects %s supplied resources before rasterization',
  async (kind) => {
    const key = kind === 'checksum' ? 'a'.repeat(64) : 'image-key';
    const resource = {
      key: kind === 'unreferenced' ? 'other' : key,
      base64: Buffer.from(TWO_BY_TWO_PNG).toString('base64'),
    };
    const { rasterizer, rasterize } = fakeRasterizer();
    const result = await renderLocalLook(
      {
        ...request(
          `<Image id="img" x={0} y={0} w={50} h={50} src="${key}" />`,
          ['img'],
        ),
        images: kind === 'duplicate' ? [resource, resource] : [resource],
      },
      {
        provider: fixedGlyphProvider,
        rasterizer,
        images: async () => undefined,
        fonts: noFonts,
      },
    );
    expect(result).toMatchObject({ ok: false, reason: 'render-failed' });
    expect(rasterize).not.toHaveBeenCalled();
  },
);

it('rejects aggregate resource bytes before allocating or rasterizing them', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const base64 = Buffer.alloc(6 * 1024 * 1024).toString('base64');
  const result = await renderLocalLook(
    {
      ...request(`<Rect id="a" x={0} y={0} w={10} h={10} ${RED} />`, ['a']),
      images: [1, 2, 3].map((n) => ({ key: `image-${n}`, base64 })),
    },
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  expect(result).toMatchObject({ ok: false, reason: 'too-large' });
  expect(rasterize).not.toHaveBeenCalled();
});

it('reads an existing legacy document image when no request resource is supplied', async () => {
  const key = 'b'.repeat(40);
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderLocalLook(request(`<Image id="img" x={0} y={0} w={50} h={50} src="${key}" />`, ['img']), { provider: fixedGlyphProvider, rasterizer, images: async (requested) => requested === key ? TWO_BY_TWO_PNG : undefined, fonts: noFonts });
  if (!result.ok) throw new Error(result.detail);
  expect(result.missingImages).toEqual([]);
  expect((rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1).materialization.resources.images[0]!.id).toBe(key);
});

it('a subset or fallback face reaches the rasterizer in a request it admits', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderLocalLook(
    request(`    <Rect id="a" x={0} y={0} w={10} h={10} ${RED} />`, ['a']),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: {
        ...noFonts,
        fallbacks: () => [
          { family: 'Fallback Sans', weight: 400, italic: false, bytes: new Uint8Array([1, 2, 3]), hash: 'aa', subsetTag: 'latin', isFallback: true },
        ],
      },
    },
  );
  expect(result).toMatchObject({ op: 'render', ok: true });
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(preflightSceneRasterizerRequest(sent)).toMatchObject({ ok: true });
});
