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
  it('is the declared roots, in the order declared, with the transform each is placed by', () => {
    const snapshot = encodeNativeSceneSnapshot(scene(), ['first', 'second']);

    expect(
      nativeScenePlacementIdentityValue(snapshot, ['first', 'second']),
    ).toEqual({
      rootIds: ['first', 'second'],
      roots: [
        { rootId: 'first', transform: expect.objectContaining({ x: 10, y: 20 }) },
        { rootId: 'second', transform: expect.objectContaining({ x: 300, y: 40 }) },
      ],
    });
  });

  it('moves when a declared root is placed somewhere else', () => {
    const before = encodeNativeSceneSnapshot(scene(), ['first']);
    const moved = createStandaloneSceneGraph();
    moved.addNode(node('frame', 'first', { transform: { x: 11, y: 20 } }));
    const after = encodeNativeSceneSnapshot(moved, ['first']);

    expect(hashNativeScenePlacement(after, ['first'])).not.toBe(
      hashNativeScenePlacement(before, ['first']),
    );
  });

  it('does not move when unrelated content inside a root changes', () => {
    // The whole point of a projection narrower than the snapshot digest: it
    // answers "is this going where the checkpoint said", not "is this the same
    // artwork".
    const before = encodeNativeSceneSnapshot(scene(), ['first', 'second']);
    const edited = scene();
    edited.updateComponent('child', 'transform', { x: 999 });
    const after = encodeNativeSceneSnapshot(edited, ['first', 'second']);

    expect(snapshotsDiffer(before, after)).toBe(true);
    expect(hashNativeScenePlacement(after, ['first', 'second'])).toBe(
      hashNativeScenePlacement(before, ['first', 'second']),
    );
  });

  it('distinguishes the same roots declared in a different order', () => {
    const snapshot = encodeNativeSceneSnapshot(scene(), ['first', 'second']);

    expect(hashNativeScenePlacement(snapshot, ['second', 'first'])).not.toBe(
      hashNativeScenePlacement(snapshot, ['first', 'second']),
    );
  });

  it('refuses a declared root the snapshot does not contain', () => {
    const snapshot = encodeNativeSceneSnapshot(scene(), ['first']);

    expect(() => hashNativeScenePlacement(snapshot, ['absent'])).toThrow(
      NativeScenePlacementError,
    );
    try {
      hashNativeScenePlacement(snapshot, ['absent']);
      expect.unreachable('placement hashing must refuse an absent root');
    } catch (error) {
      expect(error).toBeInstanceOf(NativeScenePlacementError);
      expect((error as NativeScenePlacementError).rootId).toBe('absent');
    }
  });

  it('refuses a declared root that is not actually a root', () => {
    // `child` exists, so a membership check alone would pass it. It is parented,
    // so it is not a placement the checkpoint could have promised.
    const snapshot = encodeNativeSceneSnapshot(scene(), ['first']);

    expect(() => hashNativeScenePlacement(snapshot, ['child'])).toThrow(
      NativeScenePlacementError,
    );
  });
});

function snapshotsDiffer(before: unknown, after: unknown) {
  return JSON.stringify(before) !== JSON.stringify(after);
}
