import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  collectNativeSceneSelectedNodeIds,
  encodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '../../src/serialization';

const TEN_THOUSAND_NODE_SNAPSHOT = parseNativeSceneSnapshot({
  schemaVersion: 4,
  nodes: Array.from({ length: 10_000 }, (_unused, index) => {
    const id =
      index === 0 ? 'root' : `node-${index.toString().padStart(5, '0')}`;
    return {
      id,
      type: index === 0 ? 'frame' : 'rect',
      name: id,
      parentId: index === 0 ? null : 'root',
      components: {
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      },
    };
  }),
  rootIds: ['root'],
});

function addNode(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
  init?: Parameters<typeof createTestNode>[1],
  parentId: string | null = null,
): void {
  const value = createTestNode('frame', init);
  value.id = id;
  value.name = id;
  graph.addNode(value, parentId);
}

function referenceSurfaceSnapshot() {
  const graph = createStandaloneSceneGraph();
  addNode(graph, 'instance', {
    instance: { componentSetId: 'set', variantId: 'variant' },
    componentProperties: { values: { swap: 'override-set' } },
  });
  addNode(graph, 'set', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    componentPropertyDefs: {
      definitions: [
        {
          id: 'visible',
          name: 'Visible',
          type: 'boolean',
          defaultValue: true,
        },
        {
          id: 'swap',
          name: 'Swap',
          type: 'instanceSwap',
          defaultValue: 'default-set',
          preferredValues: ['preferred-set'],
        },
      ],
    },
  });
  addNode(graph, 'variant', { componentVariant: { coordinates: {} } }, 'set');
  addNode(
    graph,
    'definition-bound-child',
    { componentPropertyRefs: { visible: 'visible' } },
    'variant',
  );
  for (const prefix of ['default', 'preferred', 'override'] as const) {
    addNode(graph, `${prefix}-set`, {
      componentSet: {
        defaultVariantId: `${prefix}-variant`,
        variantAxes: [],
      },
    });
    addNode(
      graph,
      `${prefix}-variant`,
      { componentVariant: { coordinates: {} } },
      `${prefix}-set`,
    );
  }
  addNode(graph, 'unrelated');
  return encodeNativeSceneSnapshot(graph, ['instance', 'unrelated']);
}

describe('collectNativeSceneSelectedNodeIds', () => {
  it('collects the selected hierarchy and excludes a disconnected root', () => {
    const graph = createStandaloneSceneGraph();
    addNode(graph, 'root-a');
    addNode(graph, 'child-a', undefined, 'root-a');
    addNode(graph, 'root-b');
    addNode(graph, 'child-b', undefined, 'root-b');
    const snapshot = encodeNativeSceneSnapshot(graph, ['root-a', 'root-b']);

    expect(collectNativeSceneSelectedNodeIds(snapshot, ['root-a'])).toEqual([
      'child-a',
      'root-a',
    ]);
  });

  it('retains component sets, variants, instance targets, swap targets, and definition owners', () => {
    const snapshot = referenceSurfaceSnapshot();

    expect(collectNativeSceneSelectedNodeIds(snapshot, ['instance'])).toEqual([
      'default-set',
      'default-variant',
      'definition-bound-child',
      'instance',
      'override-set',
      'override-variant',
      'preferred-set',
      'preferred-variant',
      'set',
      'variant',
    ]);
  });

  it('rejects empty, duplicate, blank, descendant, and foreign selections', () => {
    const graph = createStandaloneSceneGraph();
    addNode(graph, 'root');
    addNode(graph, 'child', undefined, 'root');
    const snapshot = encodeNativeSceneSnapshot(graph, ['root']);

    expect(() => collectNativeSceneSelectedNodeIds(snapshot, [])).toThrow();
    expect(() =>
      collectNativeSceneSelectedNodeIds(snapshot, ['root', 'root']),
    ).toThrow();
    expect(() => collectNativeSceneSelectedNodeIds(snapshot, [''])).toThrow();
    expect(() =>
      collectNativeSceneSelectedNodeIds(snapshot, ['child']),
    ).toThrow();
    expect(() =>
      collectNativeSceneSelectedNodeIds(snapshot, ['foreign']),
    ).toThrow();
  });

  it('returns a frozen, sorted, detached result without mutating the parsed DTO', () => {
    const graph = createStandaloneSceneGraph();
    addNode(graph, 'z-root');
    addNode(graph, 'a-child', undefined, 'z-root');
    const snapshot = parseNativeSceneSnapshot(
      JSON.parse(JSON.stringify(encodeNativeSceneSnapshot(graph, ['z-root']))),
    );
    const before = JSON.stringify(snapshot);
    const selection = ['z-root'];

    const result = collectNativeSceneSelectedNodeIds(snapshot, selection);

    expect(result).toEqual(['a-child', 'z-root']);
    expect(Object.isFrozen(result)).toBe(true);
    expect(result).not.toBe(selection);
    expect(JSON.stringify(snapshot)).toBe(before);
    expect(selection).toEqual(['z-root']);
  });

  it('collects a parsed 10,000-node hierarchy within five seconds', () => {
    const start = performance.now();
    const result = collectNativeSceneSelectedNodeIds(
      TEN_THOUSAND_NODE_SNAPSHOT,
      ['root'],
    );
    const elapsedMs = performance.now() - start;
    expect(result).toHaveLength(10_000);
    expect(elapsedMs).toBeLessThan(5_000);
  });
});
