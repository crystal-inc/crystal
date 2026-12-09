import { describe, it, expect, beforeEach } from 'vitest';
import fc from 'fast-check';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  getWorldTransform,
  getParentWorldOffset,
} from '../../src/geometry/worldTransform';
import {
  mapAffinePoint,
  nodeWorldAffine,
  transformAffine,
  type Affine2D,
} from '../../src/geometry/affine';
import { getRotatedCornersWorld } from '../../src/geometry/transform';
import { WorldTransformCache } from '../../src/geometry/WorldTransformCache';
import { createNode } from '../../src/nodes/factory';
import type { TransformComponent } from '../../src/nodes/types';
import { setIdGenerator } from '@repo/shared';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

/** Build a chain root→leaf; every entry but the last is a frame. Returns the leaf id. */
function chain(specs: Partial<TransformComponent>[]): {
  graph: ReturnType<typeof createStandaloneSceneGraph>;
  leafId: string;
} {
  const graph = createStandaloneSceneGraph();
  let parentId: string | null = null;
  let leafId = '';
  specs.forEach((spec, index) => {
    const node = createNode(index === specs.length - 1 ? 'rect' : 'frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0, ...spec },
    });
    graph.addNode(node, parentId);
    parentId = node.id;
    leafId = node.id;
  });
  return { graph, leafId };
}

describe('getWorldTransform', () => {
  it('reports the root placement and accumulates offsets through a plain chain', () => {
    const { graph, leafId } = chain([
      { x: 100, y: 200 },
      { x: 10, y: 20 },
      { x: 3, y: 4 },
    ]);
    const middleId = graph.getNode(leafId)!.parentId!;
    const rootId = graph.getNode(middleId)!.parentId!;

    expect(getWorldTransform(graph, rootId)).toMatchObject({
      x: 100,
      y: 200,
      rotation: 0,
    });
    expect(getWorldTransform(graph, middleId)).toMatchObject({
      x: 110,
      y: 220,
      rotation: 0,
    });
    expect(getWorldTransform(graph, leafId)).toMatchObject({
      x: 113,
      y: 224,
      rotation: 0,
    });
    expect(getParentWorldOffset(graph, null)).toEqual({ x: 0, y: 0 });
    expect(getParentWorldOffset(graph, middleId)).toEqual({ x: 110, y: 220 });

    graph.updateComponent(rootId, 'transform', { rotation: -30 });
    const turnedRoot = getWorldTransform(graph, rootId);
    expect(turnedRoot.x).toBeCloseTo(100, 8);
    expect(turnedRoot.y).toBeCloseTo(200, 8);
    expect(turnedRoot.rotation).toBeCloseTo(-30, 8);
    graph.destroy();
  });
});

describe('getWorldTransform — descendants orbit their ancestors', () => {
  // The parent spins 90° about its own centre (100, 100). That carries the
  // child's box from x∈[100,110] y∈[0,10] round to x∈[190,200] y∈[100,110], so
  // its origin lands at (190, 100). Adding the offsets up — what this function
  // used to do — leaves the child at (100, 0), a place the scene never draws it.
  const orbit = () =>
    chain([
      { x: 0, y: 0, width: 200, height: 200, rotation: 90 },
      { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    ]);

  it('carries a child around its parent and places it on the composed corners', () => {
    const { graph, leafId } = orbit();
    const world = getWorldTransform(graph, leafId);
    expect(world.x).toBeCloseTo(190, 6);
    expect(world.y).toBeCloseTo(100, 6);
    expect(world.rotation).toBeCloseTo(90, 6);

    const matrix = nodeWorldAffine(graph, leafId);
    const reported = getRotatedCornersWorld(
      world.x,
      world.y,
      10,
      10,
      world.rotation,
      world.skew,
    );
    const corners = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ].map((corner) => mapAffinePoint(matrix, corner));

    reported.forEach((corner, index) => {
      expect(corner.x).toBeCloseTo(corners[index]!.x, 9);
      expect(corner.y).toBeCloseTo(corners[index]!.y, 9);
    });

    graph.updateComponent(leafId, 'transform', { rotation: 25 });
    expect(getWorldTransform(graph, leafId).rotation).toBeCloseTo(115, 6);
    graph.destroy();
  });

  it('throws on a parent cycle rather than looping forever', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const inner = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    // Reach past the graph's own re-parenting guards to forge the cycle.
    (graph.getNode(outer.id) as { parentId: string | null }).parentId =
      inner.id;

    expect(() => getWorldTransform(graph, inner.id)).toThrow(/cycle/);
  });
});

describe('getWorldTransform — mirroring', () => {
  // A flip negates the X column, which makes the determinant negative. Reading
  // the angle straight off that column reports 180°, i.e. a node that is merely
  // mirrored would claim to be upside down. The sign belongs in scaleX instead.
  it('keeps reflection signed without adding a half-turn, and cancels a second mirror', () => {
    const { graph, leafId } = chain([
      { width: 100, height: 50, flipHorizontal: true },
      { rotation: 0 },
    ]);
    const parentId = graph.getNode(leafId)!.parentId!;

    const unrotated = getWorldTransform(graph, parentId);
    expect(unrotated.rotation).toBe(0);
    expect(unrotated.scaleX).toBeCloseTo(-1, 12);
    expect(unrotated.scaleY).toBeCloseTo(1, 12);
    expect(unrotated.skew).toBeCloseTo(0, 12);

    graph.updateComponent(leafId, 'transform', { flipHorizontal: true });
    expect(getWorldTransform(graph, leafId).scaleX).toBeCloseTo(1, 12);

    graph.updateComponent(parentId, 'transform', { rotation: 30 });
    const turned = getWorldTransform(graph, parentId);
    expect(turned.rotation).toBeCloseTo(30, 9);
    expect(turned.scaleX).toBeCloseTo(-1, 12);
    graph.destroy();
  });
});

describe('getWorldTransform — skew', () => {
  it('composes parent and leaf skew, reporting stretch when both are skewed', () => {
    const { graph, leafId } = chain([{ skew: 30 }, { skew: 0 }]);
    const parentId = graph.getNode(leafId)!.parentId!;
    const inherited = getWorldTransform(graph, leafId);
    expect(inherited.skew).toBeCloseTo(30, 9);
    expect(inherited.rotation).toBeCloseTo(0, 9);

    graph.updateComponent(parentId, 'transform', { skew: 0 });
    graph.updateComponent(leafId, 'transform', { skew: 25 });
    expect(getWorldTransform(graph, leafId).skew).toBeCloseTo(25, 9);

    graph.updateComponent(parentId, 'transform', { skew: 45 });
    graph.updateComponent(leafId, 'transform', { skew: 45 });
    const composed = getWorldTransform(graph, leafId);
    expect(composed.scaleX).toBeCloseTo(1, 9);
    expect(composed.scaleY).toBeGreaterThan(1.3);
    graph.destroy();
  });
});

// The single-source-of-truth claim, stated as a round trip: whenever the world
// matrix carries no stretch, feeding the reported placement plus the node's own
// size BACK through the canonical converter must rebuild that matrix. If it
// does, every consumer pairing this struct with `transformAffine` is exact.
describe('getWorldTransform — round-trips through the canonical converter', () => {
  const ancestor = fc.record({
    x: fc.integer({ min: -500, max: 500 }),
    y: fc.integer({ min: -500, max: 500 }),
    width: fc.integer({ min: 1, max: 400 }),
    height: fc.integer({ min: 1, max: 400 }),
    rotation: fc.integer({ min: -360, max: 360 }),
    flipHorizontal: fc.boolean(),
  });

  const leaf = fc.record({
    x: fc.integer({ min: -500, max: 500 }),
    y: fc.integer({ min: -500, max: 500 }),
    width: fc.integer({ min: 1, max: 400 }),
    height: fc.integer({ min: 1, max: 400 }),
    rotation: fc.integer({ min: -360, max: 360 }),
    // Only the LEAF may skew: a skewed ANCESTOR with rotated descendants
    // stretches an axis, which is exactly the case this round trip excludes.
    skew: fc.integer({ min: -80, max: 80 }),
    flipHorizontal: fc.boolean(),
  });

  const closeMatrix = (got: Affine2D, want: Affine2D) => {
    (['a', 'b', 'c', 'd', 'tx', 'ty'] as const).forEach((key) => {
      expect(got[key]).toBeCloseTo(want[key], 6);
    });
  };

  it('rebuilds the composed matrix from the reported placement', () => {
    fc.assert(
      fc.property(
        fc.array(ancestor, { minLength: 0, maxLength: 4 }),
        leaf,
        (ancestors, leafSpec) => {
          const { graph, leafId } = chain([...ancestors, leafSpec]);
          const world = getWorldTransform(graph, leafId);

          // Rotations and mirrors preserve axis length; the lone leaf skew is
          // applied last, so nothing downstream can stretch it.
          expect(Math.abs(world.scaleX)).toBeCloseTo(1, 6);
          expect(world.scaleY).toBeCloseTo(1, 6);

          closeMatrix(
            transformAffine({
              x: world.x,
              y: world.y,
              width: leafSpec.width,
              height: leafSpec.height,
              rotation: world.rotation,
              skew: world.skew,
              flipHorizontal: world.scaleX < 0,
            }),
            nodeWorldAffine(graph, leafId),
          );
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('WorldTransformCache', () => {
  it('keeps independent transforms for equal-version scene views and invalidates each source', () => {
    const nested = createStandaloneSceneGraph();
    const detached = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 300, y: 100, width: 500, height: 500, rotation: 0 },
    });
    const child = createNode('frame', {
      transform: { x: 10, y: 20, width: 80, height: 80, rotation: 0 },
    });
    for (const graph of [nested, detached]) {
      graph.addNode(frame);
      graph.addNode(child, graph === nested ? frame.id : null);
    }
    expect(nested.getVersion()).toBe(detached.getVersion());
    const cache = new WorldTransformCache();
    const original = cache.get(nested, child.id);
    expect(original).toMatchObject({ x: 310, y: 120 });
    const detachedOriginal = cache.get(detached, child.id);
    expect(detachedOriginal).toMatchObject({ x: 10, y: 20 });
    // Alternating readers must retain the correct warm entry for each source.
    expect(cache.get(nested, child.id)).toBe(original);
    detached.updateComponent(child.id, 'transform', { x: 50 });
    const moved = cache.get(detached, child.id);
    expect(moved).toMatchObject({ x: 50, y: 20 });
    expect(moved).not.toBe(detachedOriginal);
    expect(detachedOriginal).toMatchObject({ x: 10, y: 20 });
    expect(cache.get(nested, child.id)).toBe(original);
    cache.clear();
    const rebuiltNested = cache.get(nested, child.id);
    const rebuiltDetached = cache.get(detached, child.id);
    expect(rebuiltNested).not.toBe(original);
    expect(rebuiltDetached).not.toBe(moved);
    expect(rebuiltNested).toMatchObject({ x: 310, y: 120 });
    expect(rebuiltDetached).toMatchObject({ x: 50, y: 20 });
    cache.dispose();
    nested.destroy();
    detached.destroy();
  });
});
