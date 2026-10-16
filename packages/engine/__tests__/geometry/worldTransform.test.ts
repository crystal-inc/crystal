import { describe, it, expect, beforeEach } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';
import { createStandaloneSceneGraph } from '../../src/testing';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { SYS_PARENT_ID } from '../../src/scene/keys';
import {
  getWorldTransform,
  getWorldBoxOrigin,
  getParentWorldOffset,
  localPositionUnderParent,
} from '../../src/geometry/worldTransform';
import {
  invertAffine,
  mapAffinePoint,
  nodeWorldAffine,
  transformAffine,
  type Affine2D,
} from '../../src/geometry/affine';
import { getNodeWorldBounds } from '../../src/geometry/bounds';
import type { SceneGraphLike } from '../../src/scene/SceneGraphLike';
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
    const node = createNode('rect', {
      transform: { x: 10, y: 20, rotation: 45, width: 100, height: 100 },
    });
    g.addNode(node);
    const wt = getWorldTransform(g, node.id);
    expect(wt.x).toBe(10);
    expect(wt.y).toBe(20);
    expect(wt.rotation).toBe(45);
  });

  it('accumulates parent offsets', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 100, y: 200, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    const rect = createNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 },
    });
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
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, Symbol('cycle-fixture'));
    const outer = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const inner = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    // Model corrupt persisted/remote parent links, bypassing the command guard.
    try {
      nodes.get(outer.id)!.set(SYS_PARENT_ID, inner.id);
      // Native graphs project remote cycles to a forest. Foreign readers still
      // need the geometry walk's cycle guard.
      expect(() => getWorldTransform(graph, inner.id)).not.toThrow();
      const read = graph.getNode.bind(graph);
      graph.getNode = (id) => {
        const node = read(id);
        return node
          ? { ...node, parentId: id === outer.id ? inner.id : outer.id }
          : node;
      };
      expect(() => getWorldTransform(graph, inner.id)).toThrow(/cycle/);
    } finally {
      graph.destroy();
      doc.destroy();
    }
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
    const { graph, leafId } = chain([{ rotation: 30, flipHorizontal: true }]);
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
    const frame = createNode('frame', {
      transform: { x: 100, y: 100, width: 500, height: 500, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    const cache = new WorldTransformCache();
    const wt1 = cache.get(graph, child.id);
    const wt2 = cache.get(graph, child.id);
    expect(wt1).toBe(wt2); // same reference = cache hit
  });

  it('invalidates on version change', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 },
    });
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
    const node = createNode('rect', {
      transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 },
    });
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
    const frame = createNode('frame', {
      transform: { x: 50, y: 60, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    expect(getParentWorldOffset(g, frame.id)).toEqual({ x: 50, y: 60 });
  });
});

// Independent legacy placement formula, including the dimension-read boundary.
function legacyOrigin(graph: SceneGraphLike, id: string) {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0 };
  const { width, height } = node.components.transform;
  const world = nodeWorldAffine(graph, id);
  const centre = mapAffinePoint(world, { x: width / 2, y: height / 2 });
  return { x: centre.x - width / 2, y: centre.y - height / 2 };
}

function legacyPosition(
  graph: SceneGraphLike,
  id: string,
  parentId: string | null,
) {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0 };
  const world = legacyOrigin(graph, id);
  if (!parentId) return { x: world.x, y: world.y };
  const { width, height } = node.components.transform;
  const centre = mapAffinePoint(
    invertAffine(nodeWorldAffine(graph, parentId)),
    {
      x: world.x + width / 2,
      y: world.y + height / 2,
    },
  );
  return { x: centre.x - width / 2, y: centre.y - height / 2 };
}

function expectLegacyPlacement(
  actual: () => object,
  legacy: () => object,
  reset?: () => void,
) {
  function capture(read: () => object) {
    try {
      return { value: read() };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
  reset?.();
  const expected = capture(legacy);
  reset?.();
  expect(capture(actual)).toEqual(expected);
}

describe('world placement reads', () => {
  it('preserves exact origin, bounds and reparent reads when dimensions change between reads', () => {
    const { graph, leafId } = chain([
      { rotation: 31, skew: 23 },
      { x: 19, y: -7 },
    ]);
    try {
      const nodes = graph.getAllNodes();
      const leaf = nodes.get(leafId)!;
      const parentId = leaf.parentId!;
      const different = {
        ...leaf,
        components: {
          ...leaf.components,
          transform: {
            ...leaf.components.transform,
            width: 1e150,
            height: 1e150,
          },
        },
      };
      let reads = 0;
      const trace: string[] = [];
      graph.getNode = (id) => {
        trace.push(id);
        if (id === leafId) {
          if (++reads === 1) return different;
          different.components.transform.width = 41;
          different.components.transform.height = 43;
        }
        return nodes.get(id);
      };
      const reset = () => {
        reads = 0;
        trace.length = 0;
        different.components.transform.width =
          different.components.transform.height = 1e150;
      };
      for (const [actual, legacy, expectedTrace] of [
        [
          () => getWorldBoxOrigin(graph, leafId),
          () => legacyOrigin(graph, leafId),
          [leafId, leafId, parentId],
        ],
        [
          () => getParentWorldOffset(graph, parentId),
          () => legacyOrigin(graph, parentId),
          [parentId, parentId],
        ],
        [
          () => localPositionUnderParent(graph, leafId, null),
          () => legacyPosition(graph, leafId, null),
          [leafId, leafId, leafId, parentId],
        ],
        [
          () => localPositionUnderParent(graph, leafId, parentId),
          () => legacyPosition(graph, leafId, parentId),
          [leafId, leafId, leafId, parentId, parentId],
        ],
        [
          () => getNodeWorldBounds(graph, leafId),
          () => {
            const node = graph.getNode(leafId)!;
            const { x, y } = legacyOrigin(graph, leafId);
            return {
              x,
              y,
              width: node.components.transform.width,
              height: node.components.transform.height,
            };
          },
          [leafId, leafId, leafId, parentId],
        ],
      ] satisfies [() => object, () => object, string[]][]) {
        expectLegacyPlacement(actual, legacy, reset);
        expect(trace).toEqual(expectedTrace);
      }
    } finally {
      graph.destroy();
    }
  });

  it('preserves foreign-reader missing nodes, parent cycles, non-finite inputs and singular inverses', () => {
    const { graph, leafId } = chain([{ rotation: 31 }, { x: 19, y: -7 }]);
    try {
      // These deliberately malformed values belong to a foreign read adapter.
      // Current native scene snapshots are immutable and normal operations
      // reject non-finite geometry, singular skew and cyclic parentage.
      const sourceLeaf = graph.getNode(leafId)!;
      const sourceParent = graph.getParent(leafId)!;
      const leaf = {
        ...sourceLeaf,
        components: {
          ...sourceLeaf.components,
          transform: { ...sourceLeaf.components.transform },
        },
      };
      const parent = {
        ...sourceParent,
        components: {
          ...sourceParent.components,
          transform: { ...sourceParent.components.transform },
        },
      };
      const sourceGetNode = graph.getNode.bind(graph);
      graph.getNode = (id) =>
        id === leaf.id ? leaf : id === parent.id ? parent : sourceGetNode(id);
      const queries = (id: string) => {
        expectLegacyPlacement(
          () => getWorldBoxOrigin(graph, id),
          () => legacyOrigin(graph, id),
        );
        for (const parentId of [null, parent.id, 'missing-parent'])
          expectLegacyPlacement(
            () => localPositionUnderParent(graph, id, parentId),
            () => legacyPosition(graph, id, parentId),
          );
      };
      queries('missing');
      expect(getParentWorldOffset(graph, null)).toEqual({ x: 0, y: 0 });
      expect(getParentWorldOffset(graph, 'missing')).toEqual({ x: 0, y: 0 });
      expect(getNodeWorldBounds(graph, 'missing')).toEqual({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
      });
      for (const value of [
        NaN,
        Infinity,
        -Infinity,
        -0,
        1e-13,
        Number.MAX_VALUE,
      ]) {
        leaf.components.transform.width = value;
        queries(leafId);
      }
      leaf.components.transform.width = 100;
      parent.components.transform.skew = 90;
      queries(leafId);
      expect(() => localPositionUnderParent(graph, leafId, parent.id)).toThrow(
        'matrix is singular',
      );
      parent.parentId = leafId;
      queries(leafId);
      expect(() => getWorldBoxOrigin(graph, leafId)).toThrow('cycle detected');
    } finally {
      graph.destroy();
    }
  });
});
