import { describe, expect, it, vi } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { syntheticFontFace } from '@repo/workspace/testing';
import { componentLayerId } from '@repo/engine/scene';
import {
  buildTextDocFragment,
  createInstanceNode,
  createNode,
} from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { collectPreviewResources } from '@/features/workspace-preview/generation/collectPreviewResources';
import type { PreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';

const INTER = { family: 'Inter', weight: 400, italic: false };
const ROBOTO = { family: 'Roboto', weight: 700, italic: true };

/**
 * A page whose text actually carries the given typeface marks, so the font scan
 * runs for real rather than against a stubbed module.
 */
function pageWithText(
  ...fonts: { family: string; weight: number; italic: boolean }[]
) {
  const sceneGraph = createStandaloneSceneGraph();
  for (const [index, font] of fonts.entries()) {
    sceneGraph.addNode(
      createNode('text', {
        transform: { x: index * 10, y: 0, width: 100, height: 20, rotation: 0 },
        text: {
          doc: buildTextDocFragment([
            {
              runs: [
                {
                  text: 'Ag',
                  marks: [
                    {
                      type: 'fontFamily',
                      attrs: { value: font.family, tokenRef: null },
                    },
                    {
                      type: 'fontWeight',
                      attrs: { value: font.weight, tokenRef: null },
                    },
                    {
                      type: 'fontStyle',
                      attrs: {
                        value: font.italic ? 'italic' : 'normal',
                        tokenRef: null,
                      },
                    },
                  ],
                },
              ],
            },
          ]),
        },
      } as never),
    );
  }
  return { sceneGraph };
}

function pageWithImages(...srcs: string[]) {
  const sceneGraph = createStandaloneSceneGraph();
  srcs.forEach((src, index) => {
    sceneGraph.addNode(
      createNode('image', {
        transform: { x: index * 10, y: 0, width: 10, height: 10, rotation: 0 },
        image: { src },
        fills: {
          fills: [
            {
              paint: { type: 'image', imageHash: src },
              opacity: 1,
              visible: true,
            },
          ],
        },
      } as never),
    );
  });
  return { sceneGraph };
}

function fontSource(
  resident: Record<string, Uint8Array> = {},
): PreviewFontSource & { ensureResident: ReturnType<typeof vi.fn> } {
  return {
    ensureResident: vi.fn(async () => undefined),
    findAll: (family) => {
      const bytes = resident[family];
      return bytes ? [{ bytes }] : [];
    },
  };
}

describe('collectPreviewResources', () => {
  it('takes image bytes from the clone, which is the only place they are guaranteed to exist', async () => {
    const result = await collectPreviewResources(
      {
        loadImage: async (id: string) =>
          id === 'image-1' ? new Uint8Array([1, 2, 3]) : null,
        getFonts: () => [],
      },
      pageWithImages('image-1'),
      fontSource(),
    );

    // The same asset referenced as a node AND as a fill is collected once.
    expect(result.images).toEqual([
      { src: 'image-1', bytes: new Uint8Array([1, 2, 3]) },
    ]);
  });

  it('keeps inline web image bytes available in a reopened preview clone', async () => {
    const src = 'data:image/png;base64,AQID';
    const result = await collectPreviewResources(
      { loadImage: async () => null, getFonts: () => [] },
      pageWithImages(src),
      fontSource(),
    );
    expect(result.images).toEqual([{ src, bytes: new Uint8Array([1, 2, 3]) }]);
  });

  it('uses the document variable source face for a weight introduced by an edit', async () => {
    const body = syntheticFontFace({
      weightClass: 400,
      wght: { min: 100, default: 400, max: 900 },
    });
    const source = fontSource();
    const result = await collectPreviewResources(
      {
        loadImage: async () => null,
        getFonts: () => [{ id: 'web-face', ...INTER, bytes: body }],
      },
      pageWithText({ ...INTER, weight: 700 }),
      source,
    );
    expect(result.fonts).toEqual([{ ...INTER, weight: 700, bytes: body }]);
    expect(source.ensureResident).not.toHaveBeenCalled();
  });

  it('draws a weight a static document face cannot draw from a resident face instead', async () => {
    const source = fontSource();
    await collectPreviewResources(
      {
        loadImage: async () => null,
        getFonts: () => [
          {
            id: 'static-bold',
            ...INTER,
            weight: 700,
            bytes: syntheticFontFace({ weightClass: 700 }),
            axes: { wght: 700 },
          },
        ],
      },
      pageWithText({ ...INTER, weight: 300 }),
      source,
    );
    expect(source.ensureResident).toHaveBeenCalledWith([
      expect.objectContaining({ ...INTER, weight: 300 }),
    ]);
  });

  it('rejects a required image that is absent from the immutable clone', async () => {
    await expect(
      collectPreviewResources(
        { loadImage: async () => null, getFonts: () => [] },
        pageWithImages('missing'),
        fontSource(),
      ),
    ).rejects.toThrow('missing image "missing"');
  });

  it('prefers the bytes the document embeds over an identically-tupled resident face', async () => {
    const embedded = new Uint8Array([4, 5, 6]);

    const result = await collectPreviewResources(
      {
        loadImage: async () => null,
        getFonts: () => [{ id: 'font-1', ...INTER, bytes: embedded }],
      },
      pageWithText(INTER),
      fontSource({ Inter: new Uint8Array([9, 9]) }),
    );

    // A document was laid out with the binary it carries; a same-tuple face
    // registered by whatever else is running is not guaranteed to be it.
    expect(result.fonts).toEqual([{ ...INTER, bytes: embedded }]);
  });

  it('does not pay for residency when the document embeds every face it uses', async () => {
    const fonts = fontSource();

    await collectPreviewResources(
      {
        loadImage: async () => null,
        getFonts: () => [
          { id: 'font-1', ...INTER, bytes: new Uint8Array([4]) },
        ],
      },
      pageWithText(INTER),
      fonts,
    );

    expect(fonts.ensureResident).not.toHaveBeenCalled();
  });

  it('makes an absent face resident, then reads it back', async () => {
    const fonts = fontSource({ Roboto: new Uint8Array([9, 10]) });

    const result = await collectPreviewResources(
      { loadImage: async () => null, getFonts: () => [] },
      pageWithText(ROBOTO),
      fonts,
    );

    expect(fonts.ensureResident).toHaveBeenCalledOnce();
    expect(result.fonts).toEqual([
      { ...ROBOTO, bytes: new Uint8Array([9, 10]) },
    ]);
  });

  it('keeps every resident unicode subset needed by one logical font tuple', async () => {
    const residentFaces = [
      { bytes: new Uint8Array([1]), subsetTag: 'latin' },
      { bytes: new Uint8Array([2]), subsetTag: 'cyrillic' },
    ];
    const fonts = {
      ensureResident: vi.fn(async () => undefined),
      findAll: () => residentFaces,
    } satisfies PreviewFontSource;

    const result = await collectPreviewResources(
      { loadImage: async () => null, getFonts: () => [] },
      pageWithText(ROBOTO),
      fonts,
    );

    expect(result.fonts).toEqual([
      { ...ROBOTO, bytes: new Uint8Array([1]), subsetTag: 'latin' },
      { ...ROBOTO, bytes: new Uint8Array([2]), subsetTag: 'cyrillic' },
    ]);
  });

  it('includes the source-marked text fallback even when no span authors it', async () => {
    const fonts = {
      ensureResident: vi.fn(async () => undefined),
      findAll: () => [{ bytes: new Uint8Array([9]) }],
      findFallbacks: () => [
        {
          family: 'Inter',
          weight: 400,
          italic: false,
          bytes: new Uint8Array([1, 2]),
          isFallback: true as const,
        },
      ],
    } satisfies PreviewFontSource;

    const result = await collectPreviewResources(
      { loadImage: async () => null, getFonts: () => [] },
      pageWithText(ROBOTO),
      fonts,
    );

    expect(result.fonts).toEqual([
      { ...ROBOTO, bytes: new Uint8Array([9]) },
      {
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: new Uint8Array([1, 2]),
        isFallback: true,
      },
    ]);
  });

  it.each([
    ['the same bytes', new Uint8Array([4, 5, 6])],
    ['different resident bytes', new Uint8Array([9, 9, 9])],
  ])(
    'merges the fallback marker onto document-owned bytes when the source has %s',
    async (_case, fallbackBytes) => {
      const embedded = new Uint8Array([4, 5, 6]);
      const fonts = {
        ensureResident: vi.fn(async () => undefined),
        findAll: () => [],
        findFallbacks: () => [
          {
            ...INTER,
            bytes: fallbackBytes,
            isFallback: true as const,
          },
        ],
      } satisfies PreviewFontSource;

      const result = await collectPreviewResources(
        {
          loadImage: async () => null,
          getFonts: () => [{ id: 'font-1', ...INTER, bytes: embedded }],
        },
        pageWithText(INTER),
        fonts,
      );

      expect(result.fonts).toEqual([
        { ...INTER, bytes: embedded, isFallback: true },
      ]);
    },
  );

  it('keeps a preview renderable when an optional face cannot be made resident', async () => {
    // Render-core falls back to a bundled face, so a missing font degrades the
    // output rather than failing the bake.
    await expect(
      collectPreviewResources(
        { loadImage: async () => null, getFonts: () => [] },
        pageWithText(ROBOTO),
        fontSource(),
      ),
    ).resolves.toEqual({ images: [], fonts: [] });
  });

  it('draws with the face whose bytes are the weight when another is stored under it too', async () => {
    // As earlier native builds left files: a static SemiBold registered for
    // every weight its text used, stored as "Inter 400" beside the real
    // Regular. The thumbnail used to be refused for the pair.
    const semiBold = syntheticFontFace({ weightClass: 600, marker: 6 });
    const regular = syntheticFontFace({ weightClass: 400, marker: 4 });
    const result = await collectPreviewResources(
      {
        loadImage: async () => null,
        getFonts: () => [
          { id: 'native-font:semibold-as-400', ...INTER, bytes: semiBold },
          { id: 'native-font:regular', ...INTER, bytes: regular },
        ],
      },
      pageWithText(INTER),
      fontSource(),
    );
    expect(result.fonts).toEqual([{ ...INTER, bytes: regular }]);
  });

  it('picks one of two different binaries for one tuple, whatever their stored order', async () => {
    const a = { id: 'a', ...INTER, bytes: new Uint8Array([1]) };
    const b = { id: 'b', ...INTER, bytes: new Uint8Array([2]) };
    for (const fonts of [
      [a, b],
      [b, a],
    ]) {
      const result = await collectPreviewResources(
        { loadImage: async () => null, getFonts: () => fonts },
        pageWithText(INTER),
        fontSource(),
      );
      expect(result.fonts).toEqual([{ ...INTER, bytes: a.bytes }]);
    }
  });
});
it('retains distinct embedded unicode subsets in reopened native previews', async () => {
  const result = await collectPreviewResources(
    {
      loadImage: async () => null,
      getFonts: () => [
        {
          id: 'latin',
          ...INTER,
          subsetTag: 'latin',
          bytes: new Uint8Array([0, 255]),
        },
        {
          id: 'extended',
          ...INTER,
          subsetTag: 'latin-ext',
          bytes: new Uint8Array([255, 1]),
        },
      ],
    },
    pageWithText(INTER),
    fontSource(),
  );
  expect(result.fonts).toEqual([
    { ...INTER, subsetTag: 'latin', bytes: new Uint8Array([0, 255]) },
    { ...INTER, subsetTag: 'latin-ext', bytes: new Uint8Array([255, 1]) },
  ]);
});

it('collects distinct overridden fonts and source images from two cross-page occurrences of one component', async () => {
  const document = await WorkspaceDoc.createEphemeral({
    workspaceId: 'preview-occurrence-resources',
  });
  try {
    const source = document.getPages()[0]!;
    const graph = source.sceneGraph;
    graph.addNode({
      ...createNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    });
    graph.addNode(
      {
        ...createNode('frame', { componentVariant: { coordinates: {} } }),
        id: 'variant',
      },
      'set',
    );
    const layer = componentLayerId('label');
    const label = createNode('text', { componentLayer: { id: layer } });
    label.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Label', marks: [] }] },
    ]);
    graph.addNode({ ...label, id: 'label' }, 'variant');
    graph.addNode(
      {
        ...createNode('image', {
          componentLayer: { id: componentLayerId('photo') },
          image: { src: 'data:image/png;base64,AQID', fit: 'cover' },
        }),
        id: 'photo',
      },
      'variant',
    );
    const page = document.getPage(document.addPage('Instances'))!;
    for (const family of ['First', 'Second']) {
      const instance = createInstanceNode({
        componentSetId: 'set',
        variantId: 'variant',
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      instance.components.instanceOverrides = {
        properties: [
          {
            layerPath: [componentLayerId('deleted-photo')],
            property: {
              kind: 'component-field',
              component: 'image',
              path: ['src'],
            },
            value: { kind: 'value', value: 'unavailable-dormant-image' },
          },
          {
            layerPath: [layer],
            property: { kind: 'text-field', field: 'fontFamily' },
            value: { kind: 'value', value: family },
          },
        ],
      };
      page.sceneGraph.addNode(instance);
    }
    const result = await collectPreviewResources(
      document,
      page,
      fontSource({ First: new Uint8Array([1]), Second: new Uint8Array([2]) }),
    );
    expect(result.fonts.map(({ family }) => family).sort()).toEqual([
      'First',
      'Second',
    ]);
    expect(result.images).toEqual([
      { src: 'data:image/png;base64,AQID', bytes: new Uint8Array([1, 2, 3]) },
    ]);
  } finally {
    await document.destroy();
  }
});

it('uses explicit instance fills when the source changes or becomes unavailable', async () => {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'preview-explicit-fill',
  });
  try {
    const graph = doc.getPages()[0]!.sceneGraph;
    const imageFill = (imageHash: string) => ({
      paint: { type: 'image' as const, imageHash, scaleMode: 'fill' as const },
      visible: true,
      opacity: 1,
    });
    const variant = createNode('frame', {
      componentVariant: { coordinates: {} },
      fills: { fills: [imageFill('unused-image')] },
    });
    const set = createNode('frame', {
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    const page = doc.getPage(doc.addPage('Instances'))!;
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: variant.components.transform,
    });
    instance.components.fills = { fills: [imageFill('own-image')] };
    page.sceneGraph.addNode(instance);
    const bytes = new Uint8Array([1, 2, 3]);
    doc.addImage('own-image', bytes);
    const images = async () =>
      (await collectPreviewResources(doc, page, fontSource())).images;
    expect(await images()).toEqual([{ src: 'own-image', bytes }]);
    graph.removeNode(set.id);
    expect(await images()).toEqual([{ src: 'own-image', bytes }]);
  } finally {
    await doc.destroy();
  }
});

it('allows the instances of a page work in proportion to its size', async () => {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'preview-large-page',
  });
  try {
    const graph = doc.getPages()[0]!.sceneGraph;
    const variant = createNode('frame', {
      componentVariant: { coordinates: {} },
    });
    const set = createNode('frame', {
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    const page = doc.getPage(doc.addPage('Instances'))!;
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: variant.components.transform,
    });
    // Following a path is work for each of its steps, like layers are.
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: Array.from({ length: 500_000 }, (_, step) =>
            componentLayerId(`step-${step}`),
          ),
          property: { kind: 'node-field', field: 'name' },
          value: { kind: 'value', value: 'Far down' },
        },
      ],
    };
    page.sceneGraph.addNode(instance);
    const collect = () => collectPreviewResources(doc, page, fontSource());
    await expect(collect()).rejects.toThrow('exceeded the resolution budget');

    const rect = createNode('rect');
    const nodes = new Map(page.sceneGraph.getAllNodes());
    for (let index = 0; index < 20_000; index += 1)
      nodes.set(`rect-${index}`, rect);
    vi.spyOn(page.sceneGraph, 'getAllNodes').mockReturnValue(nodes);
    await expect(collect()).resolves.toEqual({ images: [], fonts: [] });
  } finally {
    await doc.destroy();
  }
}, 30_000);

it('requires component context when collecting a page with instances', async () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode(
    createInstanceNode({
      componentSetId: 'set',
      variantId: 'variant',
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    }),
  );
  try {
    await expect(
      collectPreviewResources(
        { loadImage: async () => null, getFonts: () => [] },
        { sceneGraph: graph },
        fontSource(),
      ),
    ).rejects.toThrow('require their page and component context');
  } finally {
    graph.destroy();
  }
});
