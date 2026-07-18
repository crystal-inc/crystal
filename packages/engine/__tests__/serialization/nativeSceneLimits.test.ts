import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes';
import { createStandaloneSceneGraph } from '../../src/testing';
import { assertNativeSceneLimit } from '../../src/serialization/nativeSceneLimitValidation';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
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
    schemaVersion: 1 as const,
    fonts: [],
    images: [],
    variableSets: [],
    variableModes: [],
    variableCollections: [],
    activeVariableModes: [],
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

  it('deterministically reaches node, root, depth, and string limits', () => {
    const nodesAtLimit = Array.from(
      { length: NATIVE_SCENE_SNAPSHOT_LIMITS.maxNodes },
      (_unused, index) =>
        snapshotNode(`node-${index}`, index === 0 ? null : 'node-0'),
    );
    const nodeSnapshot = {
      schemaVersion: 1,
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
        schemaVersion: 1,
        nodes: rootNodes,
        rootIds: rootsAtLimit,
      }),
    ).not.toThrow();
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 1,
        nodes: [...rootNodes, snapshotNode('root-over-limit')],
        rootIds: [...rootsAtLimit, 'root-over-limit'],
      }),
    ).toThrow(/roots/i);

    const depthNodes = Array.from(
      { length: NATIVE_SCENE_SNAPSHOT_LIMITS.maxDepth + 1 },
      (_unused, index) =>
        snapshotNode(
          `depth-${index}`,
          index === 0 ? null : `depth-${index - 1}`,
        ),
    );
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 1,
        nodes: depthNodes,
        rootIds: ['depth-0'],
      }),
    ).not.toThrow();
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 1,
        nodes: [
          ...depthNodes,
          snapshotNode(
            `depth-${NATIVE_SCENE_SNAPSHOT_LIMITS.maxDepth + 1}`,
            `depth-${NATIVE_SCENE_SNAPSHOT_LIMITS.maxDepth}`,
          ),
        ],
        rootIds: ['depth-0'],
      }),
    ).toThrow(/depth/i);

    const stringNode = snapshotNode('string');
    stringNode.name = 'x'.repeat(NATIVE_SCENE_SNAPSHOT_LIMITS.maxStringLength);
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 1,
        nodes: [stringNode],
        rootIds: ['string'],
      }),
    ).not.toThrow();
    expect(() =>
      parseNativeSceneSnapshot({
        schemaVersion: 1,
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

    const variableSets = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxVariableSets + 1 },
      (_unused, index) => ({ id: `set-${index}`, name: 'Set', variables: {} }),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({ variableSets: variableSets.slice(0, -1) }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(emptyResources({ variableSets })),
    ).toThrow(/sets/i);

    const variableModes = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxVariableModes + 1 },
      (_unused, index) => ({
        id: `mode-${index}`,
        name: 'Mode',
        group: 'Group',
        selectedSets: [],
      }),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({ variableModes: variableModes.slice(0, -1) }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(emptyResources({ variableModes })),
    ).toThrow(/modes/i);

    const variableCollections = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxVariableCollections + 1 },
      (_unused, index) => ({
        id: `collection-${index}`,
        name: 'Collection',
        modeIds: [],
      }),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          variableCollections: variableCollections.slice(0, -1),
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(emptyResources({ variableCollections })),
    ).toThrow(/collections/i);
  });

  it('deterministically reaches active-mode and variables-per-set limits', () => {
    const atLimitCount = NATIVE_SCENE_RESOURCE_LIMITS.maxActiveVariableModes;
    const modes = Array.from({ length: atLimitCount }, (_unused, index) => ({
      id: `mode-${index}`,
      name: 'Mode',
      group: 'Group',
      selectedSets: [],
    }));
    const collections = Array.from(
      { length: atLimitCount },
      (_unused, index) => ({
        id: `collection-${index}`,
        name: 'Collection',
        modeIds: [`mode-${index}`],
      }),
    );
    const active = Array.from(
      { length: atLimitCount + 1 },
      (_unused, index) => ({
        collectionId: `collection-${index % atLimitCount}`,
        modeId: `mode-${index % atLimitCount}`,
      }),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          variableModes: modes,
          variableCollections: collections,
          activeVariableModes: active.slice(0, -1),
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          variableModes: modes,
          variableCollections: collections,
          activeVariableModes: active,
        }),
      ),
    ).toThrow(/active/i);

    const variables = Object.fromEntries(
      Array.from(
        { length: NATIVE_SCENE_RESOURCE_LIMITS.maxVariablesPerSet + 1 },
        (_unused, index) => [
          `variable-${index}`,
          {
            name: `Variable ${index}`,
            type: 'string' as const,
            value: { type: 'string' as const, source: 'value' },
          },
        ],
      ),
    );
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          variableSets: [
            {
              id: 'set',
              name: 'Set',
              variables: Object.fromEntries(
                Object.entries(variables).slice(0, -1),
              ),
            },
          ],
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          variableSets: [{ id: 'set', name: 'Set', variables }],
        }),
      ),
    ).toThrow(/variables/i);
  });

  it('deterministically reaches selected-set and collection-mode limits', () => {
    const sets = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxVariableSets },
      (_unused, index) => ({ id: `set-${index}`, name: 'Set', variables: {} }),
    );
    const selectedSets = sets.map(({ id: setId }) => ({
      setId,
      status: 'enabled' as const,
    }));
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          variableSets: sets,
          variableModes: [
            { id: 'mode', name: 'Mode', group: 'Group', selectedSets },
          ],
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          variableSets: sets,
          variableModes: [
            {
              id: 'mode',
              name: 'Mode',
              group: 'Group',
              selectedSets: [...selectedSets, selectedSets[0]!],
            },
          ],
        }),
      ),
    ).toThrow(/selectedSets|entries/i);

    const modes = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxVariableModes },
      (_unused, index) => ({
        id: `mode-${index}`,
        name: 'Mode',
        group: 'Group',
        selectedSets: [],
      }),
    );
    const modeIds = modes.map(({ id }) => id);
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          variableModes: modes,
          variableCollections: [
            { id: 'collection', name: 'Collection', modeIds },
          ],
        }),
      ),
    ).not.toThrow();
    expect(() =>
      createNativeSceneResourceBundle(
        emptyResources({
          variableModes: modes,
          variableCollections: [
            {
              id: 'collection',
              name: 'Collection',
              modeIds: [...modeIds, modeIds[0]!],
            },
          ],
        }),
      ),
    ).toThrow(/modeIds|entries/i);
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
