import { expect, it, vi } from 'vitest';
import {
  LocalAgentRenderResultSchema,
  type LocalAgentEditorWorkObserver,
} from '@repo/api-contracts/local-ai/helper';
import { parse } from '@repo/crystal-format';
import { WorkspaceActionRunner } from '@repo/workspace';
import { buildRasterScene } from '@repo/design-render/rasterScene';
import {
  preflightSceneRasterizerRequest,
  type CandidateRenderDiagnosticV1,
  type SceneRasterizerRequestV1,
} from '@repo/renderer';
import {
  PROGRAM_NO_DEFINITION_REASON,
  programNotDrawnDiagnostic,
} from '@repo/renderer/render-core/channels/scenePrograms';
import { NATIVE_SCENE_RESOURCE_LIMITS } from '@repo/engine/serialization';
import { renderDetached } from '@/features/detached-render/renderDetached';
import { collectSceneImages } from '@/features/detached-render/scene/sceneImages';
import type { RenderDetachedOffThread } from '@/features/detached-render/detachedRenderJob';
import {
  crystalPage,
  fakeRasterizer,
  fixedGlyphProvider,
  noExport,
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

it.each(['default', 'override'])(
  'preserves %s component swaps and transitive sources in the isolated raster snapshot',
  async (choice) => {
    const { rasterizer, rasterize } = fakeRasterizer();
    const images = vi.fn(async (_key: string) => TWO_BY_TWO_PNG);
    const result = await renderDetached(
      {
        ...request('', ['hero']),
        crystal: `<Crystal><Page id="p1">
      <Frame id="hero" w={200} h={100}><Instance id="outer" of="va" ofSet="set-a" w={50} h={50} ${choice === 'override' ? 'props={{"icon":"set-b"}}' : ''}/></Frame>
      <ComponentSet id="set-a" axes={[]} defaultVariant="va" propDefs={[{"id":"icon","name":"Icon","type":"instanceSwap","defaultValue":"${choice === 'default' ? 'set-b' : 'base'}"}]}>
        <Variant id="va" variant={{}} w={50} h={50}><Instance id="nested-a" of="base-variant" ofSet="base" w={20} h={20} propRefs={{"mainComponent":"icon"}}/></Variant>
      </ComponentSet>
      <ComponentSet id="base" axes={[]} defaultVariant="base-variant"><Variant id="base-variant" variant={{}} w={20} h={20}/></ComponentSet>
      <Frame id="unrelated" w={500} h={500}/>
    </Page><Page id="components">
      <ComponentSet id="set-b" axes={[]} defaultVariant="vb" propDefs={[{"id":"detail","name":"Detail","type":"instanceSwap","defaultValue":"set-c"}]}>
        <Variant id="vb" variant={{}} w={20} h={20}><Instance id="nested-b" of="base-variant" ofSet="base" w={20} h={20} propRefs={{"mainComponent":"detail"}}/></Variant>
      </ComponentSet>
      <ComponentSet id="set-c" axes={[]} defaultVariant="vc"><Variant id="vc" variant={{}} w={20} h={20}><Image id="painted" w={20} h={20} src="swapped-image"/></Variant></ComponentSet>
    </Page></Crystal>`,
      },
      {
        provider: fixedGlyphProvider,
        rasterizer,
        images,
        fonts: noFonts,
      },
    );
    if (!result.ok) throw new Error(result.detail);
    expect(images.mock.calls).toEqual([['swapped-image']]);
    const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
    expect(sent.selection).toEqual({ rootIds: ['hero'] });
    expect(
      sent.materialization.snapshot.nodes.map((node) => node.id).sort(),
    ).toEqual([
      'base',
      'base-variant',
      'hero',
      'nested-a',
      'nested-b',
      'outer',
      'painted',
      'set-a',
      'set-b',
      'set-c',
      'va',
      'vb',
      'vc',
    ]);
    expect(preflightSceneRasterizerRequest(sent).ok).toBe(true);
  },
);

it('prepares fonts and images only for the selected frame and its layout dependencies', async () => {
  const { rasterizer } = fakeRasterizer();
  const faces = vi.fn(noFonts.faces);
  const preparedFamilies: string[][] = [];
  const ensureResident = vi.fn<typeof noFonts.ensureResident>(
    async (usages) => {
      preparedFamilies.push(usages.map((font) => font.family));
    },
  );
  const images = vi.fn(async (_key: string) => undefined);
  const result = await renderDetached(
    {
      ...request('', ['hero']),
      crystal: `<Crystal><Tokens id="typefaces">fontFamily family { hero: "Hero Font"; other: "Unrelated Font"; }</Tokens><Page id="p1">
      <Frame id="hero" w={200} h={100}><Text id="title" family="{family.hero}">Hero</Text></Frame>
      <Frame id="unrelated" w={200} h={100}><Text id="other-title" family="{family.other}">Other</Text><Image id="other-photo" src="unused-image" w={100} h={100}/></Frame>
    </Page></Crystal>`,
    },
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images,
      fonts: { ...noFonts, faces, ensureResident },
    },
  );
  expect(result.ok).toBe(true);
  expect(ensureResident).toHaveBeenCalledOnce();
  expect(preparedFamilies).toEqual([['Hero Font']]);
  expect(faces.mock.calls.map(([family]) => family)).toEqual(['Hero Font']);
  expect(images).not.toHaveBeenCalled();
});

it('scales the picture down to fit maxEdgePx', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderDetached(
    request(`    <Rect id="big" x={0} y={0} w={1000} h={500} ${RED} />`, [
      'big',
    ]),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.scale).toBe(0.5);
  expect(result.width).toBe(500);
  expect(result.height).toBe(250);
  expect(result.bounds).toEqual({ x: 0, y: 0, width: 1000, height: 500 });
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  // Fitting is resolved from canonical candidate geometry, not a caller-owned projection.
  expect(sent.viewport).toEqual({
    scale: 1,
    width: 1,
    height: 1,
    contentsOnly: false,
    background: { kind: 'solid', rgba: 0xffffffff },
    maxOutputBytes: 16 * 1024 * 1024,
  });
  expect(sent.selection).toEqual({ rootIds: ['big'] });
  expect(sent.framing).toEqual({
    kind: 'fit-selection',
    maxEdgePx: 500,
    maxScale: 2,
  });
});

it('renders paths with omitted handles, preserving explicit Bézier geometry and contour closure', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const subPaths = [
    {
      vertices: [
        { x: 0, y: 0 },
        { x: 50, y: 30, handleOut: { x: 20, y: -5 } },
      ],
    },
    {
      closed: true,
      vertices: [
        { x: 60, y: 60, handleIn: { x: 0, y: 0 }, vertexType: 'mirrored' },
        {
          x: 120,
          y: 40,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight',
        },
        { x: 100, y: 85 },
      ],
    },
  ];
  const result = await renderDetached(
    request(
      `<Path id="path" w={120} h={90} fill={[]} stroke="#000000" strokeWidth={2} subPaths={${JSON.stringify(subPaths)}} />`,
      ['path'],
    ),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(
    sent.materialization.snapshot.nodes[0]?.components.path?.subPaths,
  ).toEqual([
    {
      closed: false,
      vertices: [
        { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
        {
          x: 50,
          y: 30,
          handleIn: null,
          handleOut: { x: 20, y: -5 },
          vertexType: 'disconnected',
        },
      ],
    },
    {
      closed: true,
      vertices: [
        {
          x: 60,
          y: 60,
          handleIn: { x: 0, y: 0 },
          handleOut: null,
          vertexType: 'mirrored',
        },
        {
          x: 120,
          y: 40,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight',
        },
        {
          x: 100,
          y: 85,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight',
        },
      ],
    },
  ]);
});

it('places each root in pixels relative to the picture', async () => {
  const { rasterizer } = fakeRasterizer();
  const result = await renderDetached(
    request(
      `    <Rect id="a" x={100} y={50} w={100} h={100} ${RED} />
    <Rect id="b" x={400} y={250} w={100} h={100} ${RED} />`,
      ['a', 'b'],
    ),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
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
    exportFile: noExport,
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
  const result = await renderDetached(
    request(`    <Rect id="a" x={0} y={0} w={10} h={10} ${RED} />`, ['a']),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  expect(result).toMatchObject({
    op: 'render',
    ok: false,
    reason: 'render-failed',
  });
  if (result.ok) throw new Error('expected a failure');
  expect(result.detail).toContain('no surface');
});

it('retains the failed rasterizer stage and code in a timeout diagnostic', async () => {
  const result = await renderDetached(
    request(`    <Rect id="a" x={0} y={0} w={10} h={10} ${RED} />`, ['a']),
    {
      provider: fixedGlyphProvider,
      rasterizer: {
        exportFile: noExport,
        rasterize: async () => ({
          ok: false as const,
          failures: [
            {
              kind: 'operation-failed' as const,
              operation: 'settle-render' as const,
              code: 'deadline-exceeded' as const,
              rootId: null,
              message: 'Scene rasterizer request exceeded its wall-time budget',
            },
          ],
        }),
      },
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  expect(result).toMatchObject({
    ok: false,
    reason: 'timeout',
    detail:
      'operation-failed (settle-render/deadline-exceeded): Scene rasterizer request exceeded its wall-time budget',
  });
});

it('keeps layout siblings out of a nested look’s image reads and missing list', async () => {
  const reads: string[] = [];
  const result = await renderDetached(
    request(
      `<Frame id="parent" w={200} h={100} layout="row">
      <Image id="sibling" src="unrelated" w={100} h={100}/>
      <Frame id="f" w={100} h={100}><Image id="img" src="selected" w={50} h={50}/></Frame>
    </Frame>`,
      ['f'],
    ),
    {
      provider: fixedGlyphProvider,
      rasterizer: fakeRasterizer().rasterizer,
      fonts: noFonts,
      images: async (key) => {
        reads.push(key);
        return undefined;
      },
    },
  );
  expect(result).toMatchObject({ ok: true, missingImages: ['selected'] });
  expect(reads).toEqual(['selected']);
});

it('renders inline data without sending its body to the image store or missing list', async () => {
  const reads: string[] = [];
  const { rasterizer, rasterize } = fakeRasterizer();
  const data = Buffer.concat([TWO_BY_TWO_PNG, Buffer.alloc(16000)]).toString(
    'base64',
  );
  const result = await renderDetached(
    request(
      `<Image id="img" src="data:image/png;base64,${data}" w={50} h={50}/>`,
      ['img'],
    ),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      fonts: noFonts,
      images: async (key) => {
        reads.push(key);
        return undefined;
      },
    },
  );
  expect(result).toMatchObject({ ok: true, missingImages: [] });
  expect(reads).toEqual([]);
  expect(
    (rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1).materialization
      .resources.images,
  ).toHaveLength(1);
});

it('an image the document cannot load is listed and the render goes on', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderDetached(
    request(
      `    <Frame id="f" x={0} y={0} w={100} h={100} ${RED}>
      <Image id="img" x={0} y={0} w={50} h={50} src="missing-key" />
    </Frame>`,
      ['f'],
    ),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.missingImages).toEqual(['missing-key']);
  expect(rasterize).toHaveBeenCalledTimes(1);
});

it('a rasterizer that ran out of time answers timeout', async () => {
  for (const failed of [
    {
      kind: 'cancelled' as const,
      message: 'Scene rasterizer request was cancelled',
    },
    {
      kind: 'operation-failed' as const,
      operation: 'export-root' as const,
      code: 'deadline-exceeded' as const,
      rootId: 'a',
      message: 'Scene rasterizer request exceeded its wall-time budget',
    },
  ]) {
    const result = await renderDetached(
      request(`    <Rect id="a" x={0} y={0} w={10} h={10} ${RED} />`, ['a']),
      {
        provider: fixedGlyphProvider,
        rasterizer: {
          exportFile: noExport,
          rasterize: async () => ({ ok: false as const, failures: [failed] }),
        },
        images: async () => undefined,
        fonts: noFonts,
      },
    );
    expect(result).toMatchObject({ ok: false, reason: 'timeout' });
  }
});

it('a tall page drawn small reaches the rasterizer with a viewport it admits', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderDetached(
    request(
      `    <Frame id="page" x={0} y={0} w={1440} h={9000} ${RED} />`,
      ['page'],
      2000,
    ),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.height).toBe(2000);
  expect(result.width).toBe(320);
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(preflightSceneRasterizerRequest(sent)).toMatchObject({ ok: true });
});

it('carries the component set an instance renders in the snapshot, but draws only the request', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderDetached(
    request(
      `    <ComponentSet id="set" x={500} y={0} w={200} h={200} fill={[]} defaultVariant="v" axes={[]}>
      <Variant id="v" x={0} y={0} w={200} h={200} variant={{}} ${RED} />
    </ComponentSet>
    <Frame id="card" x={0} y={0} w={300} h={300} ${RED}>
      <Instance id="inst" x={10} y={10} w={200} h={200} of="v" ofSet="set" />
    </Frame>`,
      ['card'],
    ),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(sent.materialization.snapshot.rootIds).toEqual(['card', 'set']);
  expect(sent.materialization.snapshot.nodes.map((node) => node.id)).toContain(
    'v',
  );
  expect(sent.selection).toEqual({ rootIds: ['card'] });
});

it('a resource the bundle refuses answers render-failed instead of throwing', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderDetached(
    request(`    <Rect id="a" x={0} y={0} w={10} h={10} ${RED} />`, ['a']),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: {
        ...noFonts,
        fallbacks: () => [
          {
            family: 'Broken',
            weight: -1,
            italic: false,
            bytes: new Uint8Array([0]),
            hash: '00',
            isFallback: true,
          },
        ],
      },
    },
  );
  expect(result).toMatchObject({
    op: 'render',
    ok: false,
    reason: 'render-failed',
  });
  expect(rasterize).not.toHaveBeenCalled();
});

it('images past the resource count are listed missing, not fatal', async () => {
  const parsed = parse(
    crystalPage(`    <Frame id="f" x={0} y={0} w={100} h={100}>
      <Image id="one" x={0} y={0} w={10} h={10} src="first" />
      <Image id="two" x={20} y={0} w={10} h={10} src="second" />
    </Frame>`),
    { mode: 'strict' },
  );
  const built = await buildRasterScene(parsed.doc, {
    rootIds: ['f'],
    maxNodes: 100,
  });
  if (!built.ok) throw new Error(built.detail);
  try {
    const collected = await collectSceneImages(
      built.scene.graph,
      async () => TWO_BY_TWO_PNG,
      { count: 1, bytes: 1 << 20 },
    );
    expect(collected.images.map((image) => image.id)).toEqual(['first']);
    expect(collected.missingImages).toEqual(['second']);
  } finally {
    await built.scene.dispose();
  }
});

it('renders a frame image fill from request-owned image bytes', async () => {
  const { computeImageHash } = await import('@repo/shared');
  const thumbnailBytes = TWO_BY_TWO_PNG;
  const key = computeImageHash(thumbnailBytes);
  // The shape the helper sends for a search-thumbnail look: a numbered cell whose
  // frame fill is an image paint keyed by the request-owned bytes' hash.
  const fill = JSON.stringify([
    {
      paint: { type: 'image', imageHash: key, scaleMode: 'fill' },
      opacity: 1,
      visible: true,
    },
  ]);
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderDetached(
    {
      ...request(
        `    <Frame id="grid" x={0} y={0} w={304} h={224} fill="#FFFFFF">
      <Frame id="cell-1" x={12} y={12} w={280} h={200} fill={${fill}}>
        <Frame id="badge-1" x={8} y={8} w={32} h={32} radius={16} fill="#111111">
          <Text id="label-1" x={6} y={6} w={20} h={20}><p><span size={16} weight={700} fill="#FFFFFF">1</span></p></Text>
        </Frame>
      </Frame>
    </Frame>`,
        ['grid'],
      ),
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
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(
    sent.materialization.resources.images.map((image) => image.id),
  ).toEqual([key]);
  expect(sent.materialization.snapshot.nodes.map((node) => node.id)).toContain(
    'label-1',
  );
  expect(result.missingImages).toEqual([]);
  expect(result.width).toBeGreaterThan(0);
});

it.each(['synthetic-resolver-key', 'a'.repeat(40)])(
  'preserves supplied resource key %s',
  async (key) => {
    const { rasterizer, rasterize } = fakeRasterizer();
    const result = await renderDetached(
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
    const result = await renderDetached(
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
  const result = await renderDetached(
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
  const result = await renderDetached(
    request(`<Image id="img" x={0} y={0} w={50} h={50} src="${key}" />`, [
      'img',
    ]),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async (requested) =>
        requested === key ? TWO_BY_TWO_PNG : undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.missingImages).toEqual([]);
  expect(
    (rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1).materialization
      .resources.images[0]!.id,
  ).toBe(key);
});

it('a subset or fallback face reaches the rasterizer in a request it admits', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderDetached(
    request(`    <Rect id="a" x={0} y={0} w={10} h={10} ${RED} />`, ['a']),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: {
        ...noFonts,
        fallbacks: () => [
          {
            family: 'Fallback Sans',
            weight: 400,
            italic: false,
            bytes: new Uint8Array([1, 2, 3]),
            hash: 'aa',
            subsetTag: 'latin',
            isFallback: true,
          },
        ],
      },
    },
  );
  expect(result).toMatchObject({ op: 'render', ok: true });
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(preflightSceneRasterizerRequest(sent)).toMatchObject({ ok: true });
});

it('sends distinct fallback subsets through the real public rasterizer preflight', async () => {
  const fake = fakeRasterizer();
  const result = await renderDetached(
    request(`<Rect id="a" w={10} h={10} ${RED} />`, ['a']),
    {
      provider: fixedGlyphProvider,
      rasterizer: {
        exportFile: noExport,
        rasterize: async (input) => {
          const admitted = preflightSceneRasterizerRequest(input);
          if (!admitted.ok) return { ok: false, failures: [admitted.error] };
          return fake.rasterizer.rasterize(input);
        },
      },
      images: async () => undefined,
      fonts: {
        ...noFonts,
        fallbacks: () =>
          ['latin', 'latin-ext'].map((subsetTag, index) => ({
            family: 'Fallback Sans',
            weight: 400,
            italic: false,
            bytes: new Uint8Array([index + 1]),
            hash: `face-${index}`,
            subsetTag,
            isFallback: true,
          })),
      },
    },
  );
  expect(result).toMatchObject({ ok: true });
  const sent = fake.rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(
    sent.materialization.resources.fonts.map((font) => font.subsetTag).sort(),
  ).toEqual(['latin', 'latin-ext']);
  expect(
    new Set(sent.materialization.resources.fonts.map((font) => font.id)).size,
  ).toBe(2);
});

it('reports the final candidate layout and fitted pixels instead of measuring a second layout in the caller', async () => {
  const { rasterizer } = fakeRasterizer();
  const result = await renderDetached(
    request(
      `
    <Frame id="page" x={-120} y={-40} w={100} h={30} layout="column" padding={0} gap={0} wSizing="fixed">
      <Text id="heading" w={100} h={10} autoResize="auto-height">Heading</Text>
      <Rect id="contact" x={0} y={10} w={100} h={20} ${RED} />
    </Frame>`,
      ['page'],
      100,
    ),
    {
      provider: {
        internFont: () => {
          throw new Error('caller must not measure');
        },
        measureText: () => {
          throw new Error('caller must not measure');
        },
      },
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.bounds).toEqual({ x: -120, y: -40, width: 100, height: 40 });
  expect(result).toMatchObject({ width: 100, height: 40, scale: 1 });
  expect(new Map(result.geometry).get('contact')).toMatchObject({
    y: 20,
    height: 20,
  });
  expect(result.geometryChangedIds).toContain('contact');
  expect(result.roots[0]).toMatchObject({
    bounds: result.bounds,
    pixels: { x: 0, y: 0, width: 100, height: 40 },
  });
});

it('reports overlapping roots from settled geometry without another document action', async () => {
  const actions = vi.spyOn(WorkspaceActionRunner.prototype, 'run');
  try {
    const result = await renderDetached(
      request(
        `<Frame id="outer" x={30} y={40} w={100} h={100} layout="column" padding={0} gap={0}>
        <Rect id="before" w={20} h={30} ${RED} />
        <Rect id="nested" x={0} y={0} w={20} h={20} ${RED} />
      </Frame>`,
        ['outer', 'nested'],
      ),
      {
        provider: fixedGlyphProvider,
        rasterizer: fakeRasterizer().rasterizer,
        images: async () => undefined,
        fonts: noFonts,
      },
    );
    if (!result.ok) throw new Error(result.detail);
    expect(result.roots.find(({ id }) => id === 'nested')?.bounds).toEqual({
      x: 30,
      y: 70,
      width: 20,
      height: 20,
    });
    expect(actions.mock.calls.map(([label]) => label)).not.toContain(
      'Local look final geometry',
    );
  } finally {
    actions.mockRestore();
  }
});

it('keeps adjacent auto-layout sections separated in one look', async () => {
  const { rasterizer } = fakeRasterizer();
  const result = await renderDetached(
    {
      op: 'render',
      documentId: 'doc',
      rootIds: ['a', 'b'],
      maxEdgePx: 500,
      maxScale: 1,
      background: '#ffffff',
      crystal:
        crystalPage(`<Frame id="page" x={0} y={0} w={100} h={200} layout="column" gap={0} padding={0} hSizing="hug">
      <Frame id="a" x={0} y={0} w={100} h={80} fill="#ff0000" />
      <Frame id="b" x={0} y={0} w={100} h={120} fill="#0000ff" />
    </Frame>`),
    },
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.detail);
  expect(
    result.roots.map((root) => ({ id: root.id, bounds: root.bounds })),
  ).toEqual([
    { id: 'a', bounds: { x: 0, y: 0, width: 100, height: 80 } },
    { id: 'b', bounds: { x: 0, y: 80, width: 100, height: 120 } },
  ]);
});

it.each([{ rootIds: ['a', 'b'] }, { rootIds: ['b'] }])(
  'preserves nested parent placement when looking at $rootIds',
  async ({ rootIds }) => {
    const { rasterizer, rasterize } = fakeRasterizer();
    const result = await renderDetached(
      request(
        `
    <Frame id="outer" x={100} y={200} w={200} h={200}>
      <Frame id="column" x={20} y={30} w={100} h={100} layout="column" gap={0} padding={0}>
        <Frame id="a" x={0} y={0} w={100} h={40} ${RED} />
        <Frame id="b" x={0} y={0} w={100} h={60} ${RED} />
      </Frame>
    </Frame>`,
        rootIds,
      ),
      {
        provider: fixedGlyphProvider,
        rasterizer,
        images: async () => undefined,
        fonts: noFonts,
      },
    );
    if (!result.ok) throw new Error(result.detail);
    expect(result.roots.find((root) => root.id === 'b')?.bounds).toEqual({
      x: 120,
      y: 270,
      width: 100,
      height: 60,
    });
    const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
    expect(sent.layoutContext).toBe('snapshot');
    expect(sent.materialization.snapshot.rootIds).toEqual(['outer']);
    expect(
      sent.materialization.snapshot.nodes.find((node) => node.id === 'b')
        ?.parentId,
    ).toBe('column');
    expect(preflightSceneRasterizerRequest(sent).ok).toBe(true);
  },
);

it('carries nested selection bounds through a rotated ancestor', async () => {
  const { rasterizer } = fakeRasterizer();
  const result = await renderDetached(
    request(
      `
    <Frame id="outer" x={100} y={200} w={200} h={200} rotation={90}>
      <Frame id="column" x={20} y={30} w={100} h={100} layout="column" gap={0} padding={0}>
        <Frame id="a" x={0} y={0} w={100} h={40} ${RED} />
        <Frame id="b" x={0} y={0} w={100} h={60} ${RED} />
      </Frame>
    </Frame>`,
      ['a', 'b'],
    ),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.roots.map((root) => root.bounds)).toEqual([
    { x: 230, y: 220, width: 40, height: 100 },
    { x: 170, y: 220, width: 60, height: 100 },
  ]);
  expect(result.bounds).toEqual({ x: 170, y: 220, width: 100, height: 100 });
});

it('keeps independent context roots in their own world positions', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderDetached(
    request(
      `
    <Frame id="left" x={100} y={200} w={100} h={100} layout="column" gap={0} padding={0}>
      <Frame id="before" w={100} h={40} />
      <Frame id="a" w={100} h={60} ${RED} />
    </Frame>
    <Frame id="right" x={400} y={500} w={100} h={100} layout="column" gap={0} padding={0}>
      <Frame id="before2" w={100} h={20} />
      <Frame id="b" w={100} h={80} ${RED} />
    </Frame>
    <Frame id="unrelated" x={-10000} y={-10000} w={9000} h={9000} />`,
      ['a', 'b'],
    ),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.roots.map((root) => root.bounds)).toEqual([
    { x: 100, y: 240, width: 100, height: 60 },
    { x: 400, y: 520, width: 100, height: 80 },
  ]);
  expect(result.bounds).toEqual({ x: 100, y: 240, width: 400, height: 360 });
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(sent.materialization.snapshot.rootIds).toEqual(['left', 'right']);
  expect(preflightSceneRasterizerRequest(sent).ok).toBe(true);
});

it.each(['row', 'column'] as const)(
  'renders authored Hug/Fill with the canvas runtime rules in a %s',
  async (layout) => {
    const { rasterizer, rasterize } = fakeRasterizer();
    const result = await renderDetached(
      request(
        `<Frame id="outer" w={400} h={200} layout="row" wSizing="fixed" hSizing="fixed" padding={0} gap={0} ${RED}>
        <Frame id="card" w={400} h={200} layout="${layout}" wSizing="fixed" hSizing="hug" sizeH="fill" padding={0} gap={0} ${RED}>
          <Rect id="content" w={100} h={40} sizeW="fill" sizeH="fill" ${RED} />
        </Frame>
      </Frame>`,
        ['outer'],
      ),
      {
        provider: fixedGlyphProvider,
        rasterizer,
        images: async () => undefined,
        fonts: noFonts,
      },
    );
    if (!result.ok) throw new Error(result.detail);
    expect(result.bounds).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    expect(rasterize).toHaveBeenCalledOnce();
    const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
    // Transport preserves authoring. Runtime projection owns the definite size.
    expect(
      sent.materialization.snapshot.nodes.find((node) => node.id === 'card')
        ?.components.children?.flexLayout?.sizing.vertical,
    ).toBe('hug');
  },
);

it('records starts before a blocked image read and keeps resource payloads out of diagnostics', async () => {
  const { rasterizer } = fakeRasterizer();
  const events: Parameters<LocalAgentEditorWorkObserver>[0][] = [];
  let release!: (bytes: Uint8Array) => void;
  const image = new Promise<Uint8Array>((resolve) => {
    release = resolve;
  });
  const read = vi.fn(() => image);
  const pending = renderDetached(
    request(`<Image id="image" w={20} h={20} src="private://secret" />`, [
      'image',
    ]),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: read,
      fonts: noFonts,
      observer: (event) => events.push(event),
    },
  );
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  expect(events.at(-1)).toMatchObject({
    stage: 'images',
    state: 'progress',
    itemIndex: 0,
  });
  expect(events).toContainEqual(
    expect.objectContaining({
      stage: 'parse',
      state: 'started',
      execution: 'sync',
    }),
  );
  expect(events).toContainEqual(
    expect.objectContaining({ stage: 'build', state: 'completed' }),
  );
  expect(JSON.stringify(events)).not.toMatch(/private|secret|base64|image:/);
  release(TWO_BY_TWO_PNG);
  expect((await pending).ok).toBe(true);
  expect(events).toContainEqual(
    expect.objectContaining({
      stage: 'images',
      state: 'completed',
      byteCount: TWO_BY_TWO_PNG.length,
    }),
  );
  expect(events.at(-1)).toMatchObject({
    stage: 'disposal',
    state: 'completed',
  });
});

it('a throwing request observer cannot change rendering', async () => {
  const { rasterizer } = fakeRasterizer();
  expect(
    (
      await renderDetached(
        request(`<Rect id="r" w={20} h={20} ${RED} />`, ['r']),
        {
          provider: fixedGlyphProvider,
          rasterizer,
          images: async () => undefined,
          fonts: noFonts,
          observer: () => {
            throw new Error('observer');
          },
        },
      )
    ).ok,
  ).toBe(true);
});

it('carries the programs the look uses and reports each one the session could not draw', async () => {
  const { rasterizer: inner, rasterize } = fakeRasterizer();
  const rasterizer = {
    exportFile: noExport,
    rasterize: async (input: SceneRasterizerRequestV1) => {
      const result = await inner.rasterize(input);
      if (!result.ok) return result;
      return {
        ...result,
        artifact: {
          ...result.artifact,
          // A session may report one refusal more than once; the look names it once.
          diagnostics: [
            programNotDrawnDiagnostic('broken', 'error: 1: unknown identifier'),
            programNotDrawnDiagnostic('broken', 'error: 1: unknown identifier'),
          ],
        },
      };
    },
  };
  const result = await renderDetached(
    {
      ...request('', ['card']),
      crystal: `<Crystal version="1">
  <Programs>
    <Program id="broken" name="Broken" role="fill">
      <Source>half4 main(float2 p) { return half4(oops); }</Source>
    </Program>
    <Program id="unused" name="Unused" role="fill">
      <Source>half4 main(float2 p) { return half4(1); }</Source>
    </Program>
  </Programs>
  <Page id="p1" name="Page">
    <Rect id="card" x={0} y={0} w={20} h={20} fill={[{"paint":{"type":"program","programId":"broken","inputs":{}},"opacity":1,"visible":true}]} />
  </Page>
</Crystal>`,
    },
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(
    sent.materialization.resources.programs?.map((program) => program.id),
  ).toEqual(['broken']);
  // The real rasterizer's own admission takes the request with its programs.
  expect(preflightSceneRasterizerRequest(sent).ok).toBe(true);
  expect(result.programsNotDrawn).toEqual([
    { programId: 'broken', reason: 'error: 1: unknown identifier' },
  ]);
  expect(result.diagnostics).toEqual([]);
});

const programFillAttr = (id: string) =>
  `fill={[{"paint":{"type":"program","programId":"${id}","inputs":{}},"opacity":1,"visible":true}]}`;

it('exposes a painter warning from a successful capture without claiming the program was not drawn', async () => {
  const { rasterizer: inner } = fakeRasterizer();
  const rasterizer = {
    exportFile: noExport,
    rasterize: async (input: SceneRasterizerRequestV1) => {
      const result = await inner.rasterize(input);
      if (!result.ok) return result;
      return {
        ...result,
        artifact: {
          ...result.artifact,
          diagnostics: [
            {
              kind: 'lossy-rendering' as const,
              feature:
                'program-render:' +
                JSON.stringify({
                  programId: 'wave',
                  reason: 'content baked at a lower density',
                }),
              nodeId: null,
            },
          ],
        },
      };
    },
  };
  const result = await renderDetached(
    request(`<Rect id="card" w={20} h={20} ${RED} />`, ['card']),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.diagnostics).toContain(
    'program wave: content baked at a lower density',
  );
  expect(result.programsNotDrawn).toBeUndefined();
  expect(LocalAgentRenderResultSchema.safeParse(result).success).toBe(true);
});

it('names the feature and the node of a lossy-rendering diagnostic', async () => {
  const { rasterizer: inner } = fakeRasterizer();
  const rasterizer = {
    exportFile: noExport,
    rasterize: async (input: SceneRasterizerRequestV1) => {
      const result = await inner.rasterize(input);
      if (!result.ok) return result;
      return {
        ...result,
        artifact: {
          ...result.artifact,
          diagnostics: [
            {
              kind: 'lossy-rendering' as const,
              feature: 'missing-resource:image:hash-1',
              nodeId: 'card',
            },
            {
              kind: 'lossy-rendering' as const,
              feature: 'non-vector-export',
              nodeId: null,
            },
          ] satisfies CandidateRenderDiagnosticV1[],
        },
      };
    },
  };
  const result = await renderDetached(
    request(`<Rect id="card" w={20} h={20} ${RED} />`, ['card']),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.diagnostics).toEqual(
    expect.arrayContaining([
      'render:missing-resource:image:hash-1 on card',
      'render:non-vector-export',
    ]),
  );
  expect(result.diagnostics).not.toContain('render:diagnostic');
  expect(LocalAgentRenderResultSchema.safeParse(result).success).toBe(true);
});

it('reports no token or theme as missing: the scene draws their resolved values', async () => {
  const { rasterizer: inner } = fakeRasterizer();
  const rasterizer = {
    exportFile: noExport,
    rasterize: async (input: SceneRasterizerRequestV1) => {
      const result = await inner.rasterize(input);
      if (!result.ok) return result;
      return {
        ...result,
        artifact: {
          ...result.artifact,
          diagnostics: [
            'missing-resource:token:cr.color.ink',
            'missing-resource:token-set:light',
            'missing-resource:theme:theme-dark',
            'missing-resource:theme-group:appearance',
            'missing-resource:image:hash-1',
          ].map((feature) => ({
            kind: 'lossy-rendering' as const,
            feature,
            nodeId: 'card',
          })) satisfies CandidateRenderDiagnosticV1[],
        },
      };
    },
  };
  const result = await renderDetached(
    request(`<Rect id="card" w={20} h={20} ${RED} />`, ['card']),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(
    result.diagnostics.filter((entry) => entry.startsWith('render:')),
  ).toEqual(['render:missing-resource:image:hash-1 on card']);
});

it('reports a used program with no definition as not drawn', async () => {
  const { rasterizer } = fakeRasterizer();
  const result = await renderDetached(
    request(
      `<Rect id="card" x={0} y={0} w={20} h={20} ${programFillAttr('ghost')} />`,
      ['card'],
    ),
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  expect(result.programsNotDrawn).toEqual([
    { programId: 'ghost', reason: PROGRAM_NO_DEFINITION_REASON },
  ]);
  expect(PROGRAM_NO_DEFINITION_REASON).toBe('no definition');
});

it('names each program past the program limit of a look as not drawn', async () => {
  const { rasterizer, rasterize } = fakeRasterizer();
  const limit = NATIVE_SCENE_RESOURCE_LIMITS.maxPrograms;
  const ids = Array.from(
    { length: limit + 2 },
    (_, index) => `p${String(index).padStart(4, '0')}`,
  );
  const programs = ids
    .map(
      (id) =>
        `    <Program id="${id}" name="${id}" role="fill">\n      <Source>half4 main(float2 p) { return half4(1); }</Source>\n    </Program>`,
    )
    .join('\n');
  const rects = ids
    .map(
      (id, index) =>
        `    <Rect id="r${index}" x={${index}} y={0} w={1} h={1} ${programFillAttr(id)} />`,
    )
    .join('\n');
  const result = await renderDetached(
    {
      ...request('', ['card']),
      crystal: `<Crystal version="1">\n  <Programs>\n${programs}\n  </Programs>\n  <Page id="p1" name="Page">\n    <Frame id="card" x={0} y={0} w={300} h={10}>\n${rects}\n    </Frame>\n  </Page>\n</Crystal>`,
    },
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: noFonts,
    },
  );
  if (!result.ok) throw new Error(result.detail);
  const sent = rasterize.mock.calls[0]![0] as SceneRasterizerRequestV1;
  expect(sent.materialization.resources.programs).toHaveLength(limit);
  expect(result.programsNotDrawn).toEqual(
    ids.slice(limit).map((programId) => ({
      programId,
      reason: 'too many programs in one look',
    })),
  );
  expect(LocalAgentRenderResultSchema.safeParse(result).success).toBe(true);
});

it.each([
  [
    'fails',
    async () => {
      throw new Error('Worker boot failed');
    },
  ],
  [
    'is unavailable',
    async () => ({
      op: 'render' as const,
      ok: false as const,
      reason: 'renderer-unavailable' as const,
      detail: 'no worker',
    }),
  ],
])(
  'renders on the canvas thread when the native worker %s, including callers without a signal',
  async (_case, answer) => {
    const { rasterizer, rasterize } = fakeRasterizer();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const offThread = vi.fn<RenderDetachedOffThread>(
      async (_request, _editor, signal) => {
        expect(signal.aborted).toBe(false);
        return answer();
      },
    );
    try {
      const result = await renderDetached(
        request(`<Frame id="r" w={2} h={2} ${RED}/>`, ['r']),
        {
          provider: fixedGlyphProvider,
          rasterizer,
          images: async () => undefined,
          fonts: noFonts,
          renderOffThread: offThread,
        },
      );
      if (!result.ok) throw new Error(result.detail);
      expect(offThread).toHaveBeenCalledOnce();
      expect(rasterize).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  },
);
