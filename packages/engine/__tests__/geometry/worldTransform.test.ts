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
  it('returns local coords for root nodes', () => {
    const g = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 10, y: 20, rotation: 45 , width: 100, height: 100} });
    g.addNode(node);
    const wt = getWorldTransform(g, node.id);
    expect(wt.x).toBe(10);
    expect(wt.y).toBe(20);
    expect(wt.rotation).toBe(45);
  });

  it('accumulates parent offsets', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 100, y: 200 , width: 100, height: 100, rotation: 0} });
    g.addNode(frame);
    const rect = createNode('rect', { transform: { x: 10, y: 20 , width: 100, height: 100, rotation: 0} });
    g.addNode(rect, frame.id);
    const wt = getWorldTransform(g, rect.id);
    expect(wt.x).toBe(110);
    expect(wt.y).toBe(220);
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

  it('carries a child around a rotated parent instead of adding the offset', () => {
    const { graph, leafId } = orbit();
    const world = getWorldTransform(graph, leafId);

    expect(world.x).toBeCloseTo(190, 6);
    expect(world.y).toBeCloseTo(100, 6);
    expect(world.rotation).toBeCloseTo(90, 6);
  });

  // The assertion above states WHERE; this one states WHY it is that number and
  // not another: the reported placement has to land the box on the very corners
  // the composed matrix produces. It is the check that cannot be satisfied by
  // any offset-summing implementation, whatever constant it sums.
  it('places the box on the corners the composed matrix actually produces', () => {
    const { graph, leafId } = orbit();
    const world = getWorldTransform(graph, leafId);
    const matrix = nodeWorldAffine(graph, leafId);

    const reported = getRotatedCornersWorld(
      world.x,
      world.y,
      10,
      10,
      world.rotation,
      world.skew,
    );
    const truth = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ].map((corner) => mapAffinePoint(matrix, corner));

    reported.forEach((corner, index) => {
      expect(corner.x).toBeCloseTo(truth[index]!.x, 9);
      expect(corner.y).toBeCloseTo(truth[index]!.y, 9);
    });
  });

  it('sums rotation down the ancestor chain', () => {
    const { graph, leafId } = chain([{ rotation: 20 }, { rotation: 25 }]);
    expect(getWorldTransform(graph, leafId).rotation).toBeCloseTo(45, 6);
  });

  it('reports a negative canonical angle rather than its positive equivalent', () => {
    const { graph, leafId } = chain([{ rotation: -30 }]);
    expect(getWorldTransform(graph, leafId).rotation).toBeCloseTo(-30, 6);
  });

  it('leaves an unrotated chain as a plain sum of offsets', () => {
    const { graph, leafId } = chain([
      { x: 100, y: 200 },
      { x: 10, y: 20 },
      { x: 3, y: 4 },
    ]);
    const world = getWorldTransform(graph, leafId);
    expect(world.x).toBe(113);
    expect(world.y).toBe(224);
    expect(world.rotation).toBe(0);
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
    (graph.getNode(outer.id) as { parentId: string | null }).parentId = inner.id;

    expect(() => getWorldTransform(graph, inner.id)).toThrow(/cycle/);
  });
});

describe('getWorldTransform — mirroring', () => {
  // A flip negates the X column, which makes the determinant negative. Reading
  // the angle straight off that column reports 180°, i.e. a node that is merely
  // mirrored would claim to be upside down. The sign belongs in scaleX instead.
  it('reports a mirrored node as unrotated, with the sign in scaleX', () => {
    const { graph, leafId } = chain([
      { width: 100, height: 50, rotation: 0, flipHorizontal: true },
    ]);
    const world = getWorldTransform(graph, leafId);

    expect(world.rotation).toBe(0);
    expect(world.scaleX).toBeCloseTo(-1, 12);
    expect(world.scaleY).toBeCloseTo(1, 12);
    expect(world.skew).toBeCloseTo(0, 12);
  });

  it('keeps a rotated mirrored node on its own rotation', () => {
    const { graph, leafId } = chain([
      { rotation: 30, flipHorizontal: true },
    ]);
    const world = getWorldTransform(graph, leafId);

    expect(world.rotation).toBeCloseTo(30, 9);
    expect(world.scaleX).toBeCloseTo(-1, 12);
  });

  it('cancels two mirrors down the chain', () => {
    const { graph, leafId } = chain([
      { flipHorizontal: true },
      { flipHorizontal: true },
    ]);
    expect(getWorldTransform(graph, leafId).scaleX).toBeCloseTo(1, 12);
  });
});

describe('getWorldTransform — skew', () => {
  it("reports an ancestor's skew as the child's world skew", () => {
    const { graph, leafId } = chain([{ skew: 30 }, { skew: 0 }]);
    const world = getWorldTransform(graph, leafId);

    expect(world.skew).toBeCloseTo(30, 9);
    expect(world.rotation).toBeCloseTo(0, 9);
  });

  it("reports a node's own skew when no ancestor is skewed", () => {
    const { graph, leafId } = chain([{ skew: 0 }, { skew: 25 }]);
    expect(getWorldTransform(graph, leafId).skew).toBeCloseTo(25, 9);
  });

  // Two nested skews genuinely stretch an axis — no {x, y, rotation, skew} can
  // describe the result. Reporting the stretch is what stops this struct from
  // claiming a placement it cannot reproduce.
  it('reports the stretched axis produced by nesting two skews', () => {
    const { graph, leafId } = chain([{ skew: 45 }, { skew: 45 }]);
    const world = getWorldTransform(graph, leafId);

    expect(world.scaleX).toBeCloseTo(1, 9);
    expect(world.scaleY).toBeGreaterThan(1.3);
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
  it('caches results for same version', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 100, y: 100, width: 500, height: 500, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 } });
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    const cache = new WorldTransformCache();
    const wt1 = cache.get(graph, child.id);
    const wt2 = cache.get(graph, child.id);
    expect(wt1).toBe(wt2); // same reference = cache hit
  });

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
    expect(cache.get(detached, child.id)).toMatchObject({ x: 10, y: 20 });
    // Alternating readers must retain the correct warm entry for each source.
    expect(cache.get(nested, child.id)).toBe(original);
    detached.updateComponent(child.id, 'transform', { x: 50 });
    const moved = cache.get(detached, child.id);
    expect(moved).toMatchObject({ x: 50, y: 20 });
    expect(cache.get(nested, child.id)).toBe(original);
    cache.clear();
    expect(cache.get(nested, child.id)).not.toBe(original);
    expect(cache.get(detached, child.id)).not.toBe(moved);
    cache.dispose();
  });

  it('invalidates on version change', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 } });
    graph.addNode(node);

    const cache = new WorldTransformCache();
    const wt1 = cache.get(graph, node.id);

    graph.updateComponent(node.id, 'transform', { x: 999 });
    const wt2 = cache.get(graph, node.id);
    expect(wt2.x).toBe(999);
    expect(wt1).not.toBe(wt2); // different reference after invalidation
  });

  it('clear resets cache', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 } });
    graph.addNode(node);

    const cache = new WorldTransformCache();
    cache.get(graph, node.id);
    cache.clear();
    // After clear, next get should recompute
    const wt = cache.get(graph, node.id);
    expect(wt.x).toBe(10);
  });
});

describe('getParentWorldOffset', () => {
  it('returns 0,0 for null parent', () => {
    const g = createStandaloneSceneGraph();
    expect(getParentWorldOffset(g, null)).toEqual({ x: 0, y: 0 });
  });

  it('returns parent world transform', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 50, y: 60 , width: 100, height: 100, rotation: 0} });
    g.addNode(frame);
    expect(getParentWorldOffset(g, frame.id)).toEqual({ x: 50, y: 60 });
  });
});
