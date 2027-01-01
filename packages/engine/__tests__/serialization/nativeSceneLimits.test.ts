import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '../../src/testing';
import {
  componentLayerId,
  type InstancePropertyOverride,
} from '../../src/scene';
import { assertNativeSceneLimit } from '../../src/serialization/nativeSceneLimitValidation';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  decodeNativeSceneSnapshot,
  decodeNativeSceneResourceBundle,
  collectNativeSceneSelectedNodeIds,
  NATIVE_SCENE_RESOURCE_LIMITS,
  NATIVE_SCENE_SNAPSHOT_LIMITS,
  parseNativeSceneSnapshot,
  validateNativeSceneComponents,
} from '../../src/serialization';

function snapshotNode(id: string, parentId: string | null = null) {
  const node = createNode('frame');
  node.id = id;
  node.name = id;
  return {
    id,
    type: node.type,
    name: node.name,
    parentId,
    components: node.components,
  };
}

/** A component and an instance of it. */
const ROLES: Record<string, object> = {
  set: { componentSet: { defaultVariantId: 'variant', variantAxes: [] } },
  variant: { componentVariant: { coordinates: {} } },
  instance: { instance: { componentSetId: 'set', variantId: 'variant' } },
};

const boxOverride = (layer: string, field: string) =>
  ({
    layerPath: [componentLayerId(layer)],
    property: {
      kind: 'component-field',
      component: 'transform',
      path: [field],
    },
    value: { kind: 'value', value: 1 },
  }) as unknown as InstancePropertyOverride;

function emptyResources(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 2 as const,
    fonts: [],
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
    ...overrides,
  };
}

describe('native scene locked limit boundaries', () => {
  it('locks the snapshot and resource wire budgets and treats the upper bound as inclusive', () => {
    expect(NATIVE_SCENE_SNAPSHOT_LIMITS).toEqual({
      maxNodes: 10_000,
      maxRoots: 256,
      maxDepth: 9_999,
      maxStringLength: 16_384,
      maxCanonicalJsonBytes: 64 * 1024 * 1024,
      maxComponentItems: 2_048,
      maxInstanceOverrides: 65_536,
      maxPathVertices: 100_000,
    });
    expect(NATIVE_SCENE_RESOURCE_LIMITS).toEqual({
      maxFonts: 128,
      maxImages: 512,
      maxPrograms: 256,
      maxTokenSets: 256,
      maxTokenThemes: 256,
      maxTokenThemeGroups: 128,
      maxActiveTokenThemes: 128,
      maxTokensPerSet: 10_000,
      maxEntryBytes: 20 * 1024 * 1024,
      maxBundleBytes: 128 * 1024 * 1024,
      maxImageDimension: 32_768,
      maxImagePixels: 100_000_000,
      maxCanonicalJsonBytes: 256 * 1024 * 1024,
    });
    const { maxBundleBytes } = NATIVE_SCENE_RESOURCE_LIMITS;
    const label = 'Resource bundle total byte bound';
    expect(() =>
      assertNativeSceneLimit(maxBundleBytes, maxBundleBytes, label),
    ).not.toThrow();
    expect(() =>
      assertNativeSceneLimit(maxBundleBytes + 1, maxBundleBytes, label),
    ).toThrow(`${label} exceeds limit ${maxBundleBytes}`);
  });

  it('rejects a declared resource byte overflow before inspecting array entries', () => {
    const { maxEntryBytes } = NATIVE_SCENE_RESOURCE_LIMITS;
    const oversized: number[] = [];
    oversized[maxEntryBytes] = 0;
    const fonts = [{ id: 'large', bytes: oversized }];
    expect(() =>
      decodeNativeSceneResourceBundle(emptyResources({ fonts })),
    ).toThrow(
      `resource bundle.fonts[0].bytes byte bound exceeds limit ${maxEntryBytes}`,
    );
  });

  it('admits one forest at the exact node, root and string limits and rejects each overflow', () => {
    const { maxNodes, maxRoots, maxStringLength } =
      NATIVE_SCENE_SNAPSHOT_LIMITS;
    const firstRoot = snapshotNode('node-0');
    const otherRoots = Array.from({ length: maxRoots - 1 }, (_, index) =>
      snapshotNode(`node-${index + 1}`),
    );
    firstRoot.name = 'x'.repeat(maxStringLength);
    const children = Array.from({ length: maxNodes - maxRoots }, (_, index) =>
      snapshotNode(`node-${index + maxRoots}`, firstRoot.id),
    );
    const roots = [firstRoot, ...otherRoots];
    const nodes = [firstRoot, ...children, ...otherRoots];
    const rootIds = roots.map(({ id }) => id);
    const snapshot = { schemaVersion: 4, rootIds, nodes };
    const admitted = parseNativeSceneSnapshot(snapshot);
    expect(admitted.nodes).toHaveLength(maxNodes);
    expect(admitted.rootIds).toEqual(rootIds);
    expect(admitted.nodes[0]?.name).toHaveLength(maxStringLength);

    expect(() =>
      parseNativeSceneSnapshot({
        ...snapshot,
        nodes: [
          firstRoot,
          ...children,
          snapshotNode('node-over-limit', firstRoot.id),
          ...otherRoots,
        ],
      }),
    ).toThrow(/snapshot has too many nodes/i);

    const extraRoot = { ...children[0]!, parentId: null };
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 4,
        nodes: [...roots, extraRoot],
        rootIds: [...rootIds, extraRoot.id],
      }),
    ).toThrow(/snapshot has too many roots/i);

    const longName = { ...firstRoot, name: `${firstRoot.name}x` };
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 4,
        nodes: [longName],
        rootIds: [longName.id],
      }),
    ).toThrow(/long/i);
  }, 30_000);

  it('round-trips a deeply nested editable forest and rejects a disconnected cycle', () => {
    const depth = 6000;
    const nodes = Array.from({ length: depth }, (_, index) =>
      snapshotNode(String(index), index === 0 ? null : String(index - 1)),
    );
    const input = { schemaVersion: 4, rootIds: ['0'], nodes };
    const graph = decodeNativeSceneSnapshot(input);
    expect(graph.getDescendants('0').length).toBe(depth - 1);
    const encoded = encodeNativeSceneSnapshot(graph, ['0']);
    expect(encoded.nodes.at(-1)?.id).toBe(String(depth - 1));
    expect(collectNativeSceneSelectedNodeIds(encoded, ['0'])).toHaveLength(
      depth,
    );
    graph.removeNode('0');
    expect(graph.getAllNodes().size).toBe(0);
    nodes[1]!.parentId = String(depth - 1);
    expect(() => parseNativeSceneSnapshot(input)).toThrow(/cycle/);
  }, 30_000);

  it('deterministically reaches component-item and path-vertex limits', () => {
    const graph = createStandaloneSceneGraph();
    const fill = {
      paint: {
        type: 'solid' as const,
        color: { r: 0, g: 0, b: 0, a: 1 },
      },
      opacity: 1,
      visible: true,
    };
    const node = createNode('path', {
      fills: {
        fills: Array.from(
          { length: NATIVE_SCENE_SNAPSHOT_LIMITS.maxComponentItems },
          () => fill,
        ),
      },
      path: {
        fillRule: 'nonzero',
        subPaths: [
          {
            closed: false,
            vertices: Array.from(
              { length: NATIVE_SCENE_SNAPSHOT_LIMITS.maxPathVertices },
              () => ({
                x: 0,
                y: 0,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight' as const,
              }),
            ),
          },
        ],
      },
    });
    node.id = 'path';
    graph.addNode(node);
    const atLimit = encodeNativeSceneSnapshot(graph, ['path']);
    expect(atLimit.nodes[0]!.components.fills!.fills).toHaveLength(
      NATIVE_SCENE_SNAPSHOT_LIMITS.maxComponentItems,
    );
    expect(
      atLimit.nodes[0]!.components.path!.subPaths[0]!.vertices,
    ).toHaveLength(NATIVE_SCENE_SNAPSHOT_LIMITS.maxPathVertices);

    const atLimitNode = atLimit.nodes[0]!;
    const { fills, path } = atLimitNode.components;
    const subPath = path!.subPaths[0]!;
    // Keep the companion component valid and small on each rejected wire.
    const tooManyItems = {
      ...atLimit,
      nodes: [
        {
          ...atLimitNode,
          components: {
            ...atLimitNode.components,
            fills: { ...fills!, fills: [...fills!.fills, fill] },
            path: {
              ...path!,
              subPaths: [
                { ...subPath, vertices: subPath.vertices.slice(0, 2) },
              ],
            },
          },
        },
      ],
    };
    expect(() => parseNativeSceneSnapshot(tooManyItems)).toThrow(
      /fills\.fills has too many items/i,
    );

    const tooManyVertices = {
      ...atLimit,
      nodes: [
        {
          ...atLimitNode,
          components: {
            ...atLimitNode.components,
            fills: { ...fills!, fills: fills!.fills.slice(0, 1) },
            path: {
              ...path!,
              subPaths: [
                {
                  ...subPath,
                  vertices: [
                    ...subPath.vertices,
                    {
                      x: 0,
                      y: 0,
                      handleIn: null,
                      handleOut: null,
                      vertexType: 'straight',
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
    };
    expect(() => parseNativeSceneSnapshot(tooManyVertices)).toThrow(
      /subPaths has too many vertices/i,
    );
  }, 30_000);

  it('admits an instance with more changes than other lists have items, up to a limit of its own', () => {
    const { maxComponentItems, maxInstanceOverrides } =
      NATIVE_SCENE_SNAPSHOT_LIMITS;
    const box = ['x', 'y', 'width', 'height'];
    const changes = (count: number) => ({
      properties: Array.from({ length: count }, (_, index) =>
        boxOverride(`layer-${index >> 2}`, box[index & 3]!),
      ),
    });
    const graph = createStandaloneSceneGraph();
    for (const { parentId, ...node } of [
      snapshotNode('set'),
      snapshotNode('variant', 'set'),
      snapshotNode('instance'),
    ])
      graph.addNode(
        {
          ...node,
          parentId,
          components: { ...node.components, ...ROLES[node.id] },
        },
        parentId,
      );
    const instanceOverrides = changes(maxComponentItems * 2);
    graph.updateComponent('instance', 'instanceOverrides', instanceOverrides);
    const { components } = encodeNativeSceneSnapshot(graph, [
      'instance',
    ]).nodes.find(({ id }) => id === 'instance')!;
    expect(components.instanceOverrides!.properties).toHaveLength(
      maxComponentItems * 2,
    );

    const validate = (count: number) => () =>
      validateNativeSceneComponents(
        { ...components, instanceOverrides: changes(count) },
        'components',
      );
    expect(validate(maxInstanceOverrides)).not.toThrow();
    expect(validate(maxInstanceOverrides + 1)).toThrow(
      /instanceOverrides\.properties has too many items/,
    );
  }, 30_000);

  it('admits one full set of resource collections and rejects each independent count overflow', () => {
    const limits = NATIVE_SCENE_RESOURCE_LIMITS;
    const fonts = Array.from({ length: limits.maxFonts }, (_, index) => ({
      id: `font-${index}`,
      family: 'Family',
      weight: 400,
      style: 'normal' as const,
      bytes: [0],
    }));
    const images = Array.from({ length: limits.maxImages }, (_, index) => ({
      id: `image-${index}`,
      mimeType: 'image/png' as const,
      width: 1,
      height: 1,
      bytes: [0],
    }));
    const tokenSets = Array.from(
      { length: limits.maxTokenSets },
      (_, index) => ({
        id: `set-${index}`,
        name: 'Set',
        tokens: {},
      }),
    );
    const tokenSetStatuses = tokenSets.map(({ id: tokenSetId }) => ({
      tokenSetId,
      status: 'enabled' as const,
    }));
    const themes = Array.from(
      { length: limits.maxTokenThemes },
      (_, index) => ({
        id: `mode-${index}`,
        name: 'Mode',
        themeGroupId: 'collection-0',
        tokenSetStatuses: index === 0 ? tokenSetStatuses : [],
      }),
    );
    const themeIds = themes.map(({ id }) => id);
    const themeGroups = Array.from(
      { length: limits.maxTokenThemeGroups },
      (_, index) => ({
        id: `collection-${index}`,
        name: 'Group',
        themeIds: index === 0 ? themeIds : [],
      }),
    );
    const admitted = createNativeSceneResourceBundle(
      emptyResources({
        fonts,
        images,
        tokenSets,
        themes,
        themeGroups,
      }),
    );
    expect(admitted.fonts).toHaveLength(limits.maxFonts);
    expect(admitted.images).toHaveLength(limits.maxImages);
    expect(admitted.tokenSets).toHaveLength(limits.maxTokenSets);
    expect(admitted.themes).toHaveLength(limits.maxTokenThemes);
    expect(admitted.themeGroups).toHaveLength(limits.maxTokenThemeGroups);
    expect(
      admitted.themes.find(({ id }) => id === 'mode-0')?.tokenSetStatuses,
    ).toEqual(tokenSetStatuses);
    expect(
      admitted.themeGroups.find(({ id }) => id === 'collection-0')?.themeIds,
    ).toEqual(themeIds);

    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          fonts: [...fonts, { ...fonts[0]!, id: 'font-over-limit' }],
        }),
      ),
    ).toThrow(/resource bundle\.fonts count exceeds limit/i);
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          images: [...images, { ...images[0]!, id: 'image-over-limit' }],
        }),
      ),
    ).toThrow(/resource bundle\.images count exceeds limit/i);
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          tokenSets: [
            ...tokenSets,
            { id: 'set-over-limit', name: 'Set', tokens: {} },
          ],
        }),
      ),
    ).toThrow(/resource bundle\.tokenSets count exceeds limit/i);

    const themesWithoutSelection = [
      { ...themes[0]!, tokenSetStatuses: [] },
      ...themes.slice(1),
    ];
    const extraTheme = {
      ...themes[1]!,
      id: 'mode-over-limit',
      themeGroupId: 'collection-1',
    };
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          themes: [...themesWithoutSelection, extraTheme],
          themeGroups: [
            themeGroups[0]!,
            { ...themeGroups[1]!, themeIds: [extraTheme.id] },
          ],
        }),
      ),
    ).toThrow(/resource bundle\.themes count exceeds limit/i);
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          themeGroups: [
            { ...themeGroups[0]!, themeIds: [] },
            ...themeGroups.slice(1),
            { id: 'collection-over-limit', name: 'Group', themeIds: [] },
          ],
        }),
      ),
    ).toThrow(/resource bundle\.themeGroups count exceeds limit/i);

    const selected = themes[0]!;
    const group = themeGroups[0]!;
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          tokenSets,
          themes: [
            {
              ...selected,
              tokenSetStatuses: [...tokenSetStatuses, tokenSetStatuses[0]!],
            },
          ],
          themeGroups: [{ ...group, themeIds: [selected.id] }],
        }),
      ),
    ).toThrow(/tokenSetStatuses has too many entries/i);
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          themes: themesWithoutSelection,
          themeGroups: [{ ...group, themeIds: [...themeIds, themeIds[0]!] }],
        }),
      ),
    ).toThrow(/themeIds has too many entries/i);
  });

  it('deterministically reaches active-mode and tokens-per-set limits', () => {
    const atLimitCount = NATIVE_SCENE_RESOURCE_LIMITS.maxActiveTokenThemes;
    const modes = Array.from({ length: atLimitCount }, (_unused, index) => ({
      id: `mode-${index}`,
      name: 'Mode',
      themeGroupId: `collection-${index}`,
      tokenSetStatuses: [],
    }));
    const collections = Array.from(
      { length: atLimitCount },
      (_unused, index) => ({
        id: `collection-${index}`,
        name: 'Group',
        themeIds: [`mode-${index}`],
      }),
    );
    const active = Array.from(
      { length: atLimitCount + 1 },
      (_unused, index) => ({
        themeGroupId: `collection-${index % atLimitCount}`,
        themeId: `mode-${index % atLimitCount}`,
      }),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          themes: modes,
          themeGroups: collections,
          activeThemes: active.slice(0, -1),
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          themes: modes,
          themeGroups: collections,
          activeThemes: active,
        }),
      ),
    ).toThrow(/active/i);

    const tokens = Object.fromEntries(
      Array.from(
        { length: NATIVE_SCENE_RESOURCE_LIMITS.maxTokensPerSet },
        (_, index) => [
          `token-${index}`,
          {
            name: `Token ${index}`,
            type: 'fontFamily' as const,
            value: { type: 'fontFamily' as const, source: 'value' },
          },
        ],
      ),
    );
    const tokenSet = { id: 'set', name: 'Set', tokens };
    const input = emptyResources({ tokenSets: [tokenSet] });
    expect(() => createNativeSceneResourceBundle(input)).not.toThrow();
    tokens['token-over-limit'] = { ...tokens['token-0']!, name: 'Overflow' };
    expect(() => createNativeSceneResourceBundle(input)).toThrow(
      /has too many tokens/i,
    );
  });

  it('deterministically reaches image dimension and pixel limits', () => {
    const image = (width: number, height: number) => ({
      id: 'image',
      mimeType: 'image/png' as const,
      width,
      height,
      bytes: [0],
    });
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          images: [image(NATIVE_SCENE_RESOURCE_LIMITS.maxImageDimension, 1)],
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          images: [
            image(NATIVE_SCENE_RESOURCE_LIMITS.maxImageDimension + 1, 1),
          ],
        }),
      ),
    ).toThrow(/dimension|width|integer/i);
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({ images: [image(10_000, 10_000)] }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({ images: [image(10_001, 10_000)] }),
      ),
    ).toThrow(/pixel/i);
  });
});
