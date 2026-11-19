import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '../../src/testing';
import { assertNativeSceneLimit } from '../../src/serialization/nativeSceneLimitValidation';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  decodeNativeSceneSnapshot,
  collectNativeSceneSelectedNodeIds,
  NATIVE_SCENE_RESOURCE_LIMITS,
  NATIVE_SCENE_SNAPSHOT_LIMITS,
  parseNativeSceneSnapshot,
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
  it.each([
    ...Object.entries(NATIVE_SCENE_SNAPSHOT_LIMITS).map(
      ([name, limit]) => [`snapshot.${name}`, limit] as const,
    ),
    ...Object.entries(NATIVE_SCENE_RESOURCE_LIMITS).map(
      ([name, limit]) => [`resources.${name}`, limit] as const,
    ),
  ])(
    'accepts %s exactly and rejects limit + 1 arithmetically',
    (name, limit) => {
      expect(() => assertNativeSceneLimit(limit, limit, name)).not.toThrow();
      expect(() => assertNativeSceneLimit(limit + 1, limit, name)).toThrow(
        name,
      );
    },
  );

  it('deterministically reaches node, root, and string limits', () => {
    const nodesAtLimit = Array.from(
      { length: NATIVE_SCENE_SNAPSHOT_LIMITS.maxNodes },
      (_unused, index) =>
        snapshotNode(`node-${index}`, index === 0 ? null : 'node-0'),
    );
    const nodeSnapshot = {
      schemaVersion: 4,
      rootIds: ['node-0'],
      nodes: nodesAtLimit,
    };
    expect(() => parseNativeSceneSnapshot(nodeSnapshot)).not.toThrow();
    expect(() =>
      parseNativeSceneSnapshot({
        ...nodeSnapshot,
        nodes: [...nodesAtLimit, snapshotNode('node-over-limit', 'node-0')],
      }),
    ).toThrow(/nodes/i);

    const rootsAtLimit = Array.from(
      { length: NATIVE_SCENE_SNAPSHOT_LIMITS.maxRoots },
      (_unused, index) => `root-${index}`,
    );
    const rootNodes = rootsAtLimit.map((id) => snapshotNode(id));
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 4,
        nodes: rootNodes,
        rootIds: rootsAtLimit,
      }),
    ).not.toThrow();
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 4,
        nodes: [...rootNodes, snapshotNode('root-over-limit')],
        rootIds: [...rootsAtLimit, 'root-over-limit'],
      }),
    ).toThrow(/roots/i);

    const stringNode = snapshotNode('string');
    stringNode.name = 'x'.repeat(NATIVE_SCENE_SNAPSHOT_LIMITS.maxStringLength);
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 4,
        nodes: [stringNode],
        rootIds: ['string'],
      }),
    ).not.toThrow();
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 4,
        nodes: [
          {
            ...stringNode,
            name: `${stringNode.name}x`,
          },
        ],
        rootIds: ['string'],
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
    expect(collectNativeSceneSelectedNodeIds(encoded, ['0'])).toHaveLength(depth);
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

    const tooManyItems = JSON.parse(JSON.stringify(atLimit));
    tooManyItems.nodes[0].components.fills.fills.push(fill);
    expect(() => parseNativeSceneSnapshot(tooManyItems)).toThrow(/too many/i);
    const tooManyVertices = JSON.parse(JSON.stringify(atLimit));
    tooManyVertices.nodes[0].components.path.subPaths[0].vertices.push({
      x: 0,
      y: 0,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight',
    });
    expect(() => parseNativeSceneSnapshot(tooManyVertices)).toThrow(
      /vertices/i,
    );
  }, 30_000);

  it('deterministically reaches resource collection count limits', () => {
    const fonts = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxFonts + 1 },
      (_unused, index) => ({
        id: `font-${index.toString().padStart(3, '0')}`,
        family: 'Family',
        weight: 400,
        style: 'normal' as const,
        bytes: [0],
      }),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({ fonts: fonts.slice(0, -1) }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(emptyResources({ fonts })),
    ).toThrow(/font/i);

    const images = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxImages + 1 },
      (_unused, index) => ({
        id: `image-${index.toString().padStart(3, '0')}`,
        mimeType: 'image/png' as const,
        width: 1,
        height: 1,
        bytes: [0],
      }),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({ images: images.slice(0, -1) }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(emptyResources({ images })),
    ).toThrow(/image/i);

    const tokenSets = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxTokenSets + 1 },
      (_unused, index) => ({ id: `set-${index}`, name: 'Set', tokens: {} }),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({ tokenSets: tokenSets.slice(0, -1) }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(emptyResources({ tokenSets })),
    ).toThrow(/sets/i);

    const themes = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemes + 1 },
      (_unused, index) => ({
        id: `mode-${index}`,
        name: 'Mode',
        themeGroupId: 'group',
        tokenSetStatuses: [],
      }),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          themes: themes.slice(0, -1),
          themeGroups: [
            {
              id: 'group',
              name: 'Group',
              themeIds: themes.slice(0, -1).map(({ id }) => id),
            },
          ],
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(emptyResources({ themes })),
    ).toThrow(/themes/i);

    const themeGroups = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemeGroups + 1 },
      (_unused, index) => ({
        id: `collection-${index}`,
        name: 'Group',
        themeIds: [],
      }),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          themeGroups: themeGroups.slice(0, -1),
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(emptyResources({ themeGroups })),
    ).toThrow(/groups/i);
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
        { length: NATIVE_SCENE_RESOURCE_LIMITS.maxTokensPerSet + 1 },
        (_unused, index) => [
          `token-${index}`,
          {
            name: `Token ${index}`,
            type: 'fontFamily' as const,
            value: { type: 'fontFamily' as const, source: 'value' },
          },
        ],
      ),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          tokenSets: [
            {
              id: 'set',
              name: 'Set',
              tokens: Object.fromEntries(
                Object.entries(tokens).slice(0, -1),
              ),
            },
          ],
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          tokenSets: [{ id: 'set', name: 'Set', tokens: tokens }],
        }),
      ),
    ).toThrow(/tokens/i);
  });

  it('deterministically reaches selected-set and collection-mode limits', () => {
    const sets = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxTokenSets },
      (_unused, index) => ({ id: `set-${index}`, name: 'Set', tokens: {} }),
    );
    const tokenSetStatuses = sets.map(({ id: tokenSetId }) => ({
      tokenSetId,
      status: 'enabled' as const,
    }));
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          tokenSets: sets,
          themes: [
            { id: 'mode', name: 'Mode', themeGroupId: 'group', tokenSetStatuses },
          ],
          themeGroups: [{ id: 'group', name: 'Group', themeIds: ['mode'] }],
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          tokenSets: sets,
          themes: [
            {
              id: 'mode',
              name: 'Mode',
              themeGroupId: 'group',
              tokenSetStatuses: [...tokenSetStatuses, tokenSetStatuses[0]!],
            },
          ],
          themeGroups: [{ id: 'group', name: 'Group', themeIds: ['mode'] }],
        }),
      ),
    ).toThrow(/tokenSetStatuses|entries/i);

    const modes = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemes },
      (_unused, index) => ({
        id: `mode-${index}`,
        name: 'Mode',
        themeGroupId: 'collection',
        tokenSetStatuses: [],
      }),
    );
    const themeIds = modes.map(({ id }) => id);
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          themes: modes,
          themeGroups: [
            { id: 'collection', name: 'Group', themeIds },
          ],
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          themes: modes,
          themeGroups: [
            {
              id: 'collection',
              name: 'Group',
              themeIds: [...themeIds, themeIds[0]!],
            },
          ],
        }),
      ),
    ).toThrow(/themeIds|entries/i);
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
