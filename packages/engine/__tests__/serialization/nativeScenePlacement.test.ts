import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '../../src/testing';
import {
  NativeScenePlacementError,
  encodeNativeSceneSnapshot,
  hashNativeScenePlacement,
  nativeScenePlacementIdentityValue,
} from '../../src/serialization';

function node(
  type: Parameters<typeof createNode>[0],
  id: string,
  init?: Parameters<typeof createNode>[1],
) {
  const value = createNode(type, init);
  value.id = id;
  value.name = id;
  return value;
}

/**
 * Two roots and one child, so the projection has something to include, an
 * order to be sensitive to, and content to be deliberately blind to.
 */
function scene() {
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'first', { transform: { x: 10, y: 20 } }));
  graph.addNode(node('frame', 'second', { transform: { x: 300, y: 40 } }));
  graph.addNode(node('rect', 'child', { transform: { x: 1, y: 2 } }), 'first');
  return graph;
}

describe('native scene placement projection', () => {
  it('hashes declared root order and placement but ignores a child edit', () => {
    const graph = scene();
    const roots = ['first', 'second'];
    const snapshot = encodeNativeSceneSnapshot(graph, roots);
    expect(
      nativeScenePlacementIdentityValue(snapshot, ['first', 'second']),
    ).toEqual({
      rootIds: ['first', 'second'],
      roots: [
        {
          rootId: 'first',
          transform: expect.objectContaining({ x: 10, y: 20 }),
        },
        {
          rootId: 'second',
          transform: expect.objectContaining({ x: 300, y: 40 }),
        },
      ],
    });
    const originalPlacement = hashNativeScenePlacement(snapshot, roots);
    expect(hashNativeScenePlacement(snapshot, ['second', 'first'])).not.toBe(
      originalPlacement,
    );

    graph.updateComponent('child', 'transform', { x: 999 });
    const edited = encodeNativeSceneSnapshot(graph, roots);
    expect(JSON.stringify(edited)).not.toBe(JSON.stringify(snapshot));
    expect(hashNativeScenePlacement(edited, roots)).toBe(originalPlacement);

    const firstPlacement = hashNativeScenePlacement(
      encodeNativeSceneSnapshot(graph, ['first']),
      ['first'],
    );
    graph.updateComponent('first', 'transform', { x: 11 });
    const moved = encodeNativeSceneSnapshot(graph, ['first']);
    expect(hashNativeScenePlacement(moved, ['first'])).not.toBe(firstPlacement);
  });

  it('refuses both an absent root and an existing child with the correct root identity', () => {
    const snapshot = encodeNativeSceneSnapshot(scene(), ['first']);
    for (const rootId of ['absent', 'child']) {
      try {
        hashNativeScenePlacement(snapshot, [rootId]);
        expect.unreachable(`placement hashing must refuse ${rootId}`);
      } catch (error) {
        expect(error).toBeInstanceOf(NativeScenePlacementError);
        expect((error as NativeScenePlacementError).rootId).toBe(rootId);
      }
    }
  });
});
