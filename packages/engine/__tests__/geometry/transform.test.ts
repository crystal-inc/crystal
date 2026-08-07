import { describe, it, expect } from 'vitest';
import {
  computeCombinedBounds,
  computeResize,
  computeResizeSingle,
  computeRotate,
  computeScale,
  computeScaleSingle,
  getNodeBoundsRelativeToAncestor,
  getRotatedCornersWorld,
} from '../../src/geometry/transform';
import { boundsFromPoints } from '../../src/geometry/transform';
import { mapAffinePoint, nodeWorldAffine } from '../../src/geometry/affine';
import { createNode } from '../../src/nodes/factory';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import type { TransformComponent } from '../../src/nodes/types';

/**
 * The first two cases characterise the behaviour that existed BEFORE the corners
 * were derived from `transformAffine`: they must keep passing across the
 * migration, which is the whole proof that routing through the canonical
 * converter changes nothing at `skew = 0`.
 */
describe('getRotatedCornersWorld — characterization + skew', () => {
  it('returns the unrotated box corners when rotation is zero', () => {
    const corners = getRotatedCornersWorld(10, 20, 100, 50, 0);
    expect(corners).toEqual([
      { x: 10, y: 20 },
      { x: 110, y: 20 },
      { x: 110, y: 70 },
      { x: 10, y: 70 },
    ]);
  });

  it('keeps all four corners on the circumscribed circle under rotation', () => {
    const corners = getRotatedCornersWorld(0, 0, 100, 100, 37);
    const centre = { x: 50, y: 50 };
    const radius = Math.hypot(50, 50);
    for (const c of corners) {
      expect(Math.hypot(c.x - centre.x, c.y - centre.y)).toBeCloseTo(radius, 6);
    }
  });

  it('produces a parallelogram with unequal diagonals when sheared', () => {
    const c = getRotatedCornersWorld(0, 0, 100, 100, 0, 30);
    const diagonal = (a: number, b: number) =>
      Math.hypot(c[b]!.x - c[a]!.x, c[b]!.y - c[a]!.y);
    expect(diagonal(0, 2)).not.toBeCloseTo(diagonal(1, 3), 3);
  });

  it('keeps opposite sides parallel while adjacent sides stop meeting at a right angle', () => {
    const c = getRotatedCornersWorld(0, 0, 100, 100, 15, 25);
    const side = (a: number, b: number) => ({ x: c[b]!.x - c[a]!.x, y: c[b]!.y - c[a]!.y });
    const cross = (p: { x: number; y: number }, q: { x: number; y: number }) =>
      p.x * q.y - p.y * q.x;
    const dot = (p: { x: number; y: number }, q: { x: number; y: number }) =>
      p.x * q.x + p.y * q.y;
    // Parallelism alone also holds for a rectangle, so the shear has to be shown
    // to have happened at all: adjacent sides must NOT meet at a right angle.
    expect(dot(side(0, 1), side(1, 2))).not.toBeCloseTo(0, 3);
    expect(cross(side(0, 1), side(3, 2))).toBeCloseTo(0, 6);
    expect(cross(side(1, 2), side(0, 3))).toBeCloseTo(0, 6);
  });
});

/**
 * A three-level chain root → middle → leaf, in which only the middle node
 * carries an interesting transform. `getNodeBoundsRelativeToAncestor` composes
 * every INTERMEDIATE local transform and deliberately excludes the ancestor's
 * own, so the middle node's transform is exactly what must show up in the
 * result — and the root's must not.
 *
 * Expectations below are written against these names rather than the numbers
 * they happen to produce, so retuning the fixture cannot silently weaken a
 * case into a tautology.
 */
const LEAF_X = 10;
const LEAF_Y = 20;
const LEAF_W = 50;
const LEAF_H = 30;
const MID_X = 100;
const MID_Y = 70;
const MID_W = 200;
const MID_H = 100;
/** Every local transform pivots about its own box centre. */
const MID_CX = MID_W / 2;
const MID_CY = MID_H / 2;

function chain(middle: Partial<TransformComponent>) {
  const graph = createStandaloneSceneGraph();
  const root = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
  });
  graph.addNode(root);
  const middleNode = createTestNode('frame', {
    transform: { x: MID_X, y: MID_Y, width: MID_W, height: MID_H, rotation: 0, ...middle },
  });
  graph.addNode(middleNode, root.id);
  const leaf = createTestNode('rect', {
    transform: { x: LEAF_X, y: LEAF_Y, width: LEAF_W, height: LEAF_H, rotation: 0 },
  });
  graph.addNode(leaf, middleNode.id);
  return { graph, rootId: root.id, middleId: middleNode.id, leafId: leaf.id };
}

describe('getNodeBoundsRelativeToAncestor', () => {
  /**
   * The first three cases characterise the behaviour that existed BEFORE the
   * nesting walk was routed through `transformAffine`: they must keep passing
   * across the migration, which is what proves the converter reproduces the
   * hand-written trigonometry at `skew = 0`.
   */
  it('composes an intermediate rotation into the ancestor-relative box', () => {
    const { graph, rootId, leafId } = chain({ rotation: 90 });
    const bounds = getNodeBoundsRelativeToAncestor(graph, leafId, rootId);
    // A quarter turn about the middle node's centre sends local (x, y) to
    // (cx − (y − cy), cy + (x − cx)): the leaf's extents swap, its leading edge
    // in x comes from its trailing edge in y, and the offset travels with it.
    expect(bounds.x).toBeCloseTo(MID_X + MID_CX - (LEAF_Y + LEAF_H - MID_CY), 6);
    expect(bounds.y).toBeCloseTo(MID_Y + MID_CY + (LEAF_X - MID_CX), 6);
    expect(bounds.width).toBeCloseTo(LEAF_H, 6);
    expect(bounds.height).toBeCloseTo(LEAF_W, 6);
  });

  it('composes an intermediate horizontal flip into the ancestor-relative box', () => {
    const { graph, rootId, leafId } = chain({ flipHorizontal: true });
    // Mirrored about the middle node's vertical centre line, so the leaf's
    // leading edge becomes its trailing edge measured from the other side.
    expect(getNodeBoundsRelativeToAncestor(graph, leafId, rootId)).toEqual({
      x: MID_X + MID_W - LEAF_X - LEAF_W,
      y: MID_Y + LEAF_Y,
      width: LEAF_W,
      height: LEAF_H,
    });
  });

  it("excludes the ancestor's own transform", () => {
    const { graph, middleId, leafId } = chain({ rotation: 90 });
    // Asking for the leaf relative to the very node that rotates it: here the
    // rotation belongs to the ancestor, so none of it — and none of the
    // ancestor's own offset — may appear.
    expect(getNodeBoundsRelativeToAncestor(graph, leafId, middleId)).toEqual({
      x: LEAF_X,
      y: LEAF_Y,
      width: LEAF_W,
      height: LEAF_H,
    });
  });

  it('shears a descendant through an intermediate skew', () => {
    const skewDeg = 30;
    const skewRad = (skewDeg * Math.PI) / 180;
    const shear = Math.sin(skewRad);
    const squash = Math.cos(skewRad);
    const { graph, rootId, leafId } = chain({ skew: skewDeg });
    const bounds = getNodeBoundsRelativeToAncestor(graph, leafId, rootId);
    // Shearing about the middle node's centre slides x by sin(skew) per unit of
    // y off that centre and compresses y by cos(skew). The leaf box therefore
    // widens by its own height times the shear and shortens by the cosine —
    // neither of which happens if the walk keeps ignoring the parent's skew.
    expect(bounds.x).toBeCloseTo(MID_X + LEAF_X + shear * (LEAF_Y - MID_CY), 6);
    expect(bounds.y).toBeCloseTo(MID_Y + MID_CY + squash * (LEAF_Y - MID_CY), 6);
    expect(bounds.width).toBeCloseTo(LEAF_W + LEAF_H * shear, 6);
    expect(bounds.height).toBeCloseTo(LEAF_H * squash, 6);
  });
});

describe('computeResize', () => {
  it('resizes east handle', () => {
    const startNodes = new Map([
      ['a', { x: 0, y: 0, width: 100, height: 100, rotation: 0 }],
    ]);
    const startBounds = { x: 0, y: 0, width: 100, height: 100 };
    const result = computeResize(startNodes, startBounds, 'e', { x: 50, y: 0 }, {
      shift: false,
      alt: false,
    });
    expect(result.get('a')!.width).toBe(150);
  });

  it('flips when dragged past opposite edge', () => {
    const startNodes = new Map([
      ['a', { x: 0, y: 0, width: 100, height: 100, rotation: 0 }],
    ]);
    const startBounds = { x: 0, y: 0, width: 100, height: 100 };
    const result = computeResize(startNodes, startBounds, 'e', { x: -200, y: 0 }, {
      shift: false,
      alt: false,
    });
    expect(result.get('a')!.width).toBeGreaterThan(0);
  });
});

describe('computeResizeSingle', () => {
  const snap = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

  it('resizes east handle without rotation', () => {
    const result = computeResizeSingle(snap, 'e', { x: 50, y: 0 }, { shift: false, alt: false });
    expect(result.width).toBe(150);
    expect(result.height).toBe(100);
  });

  it('resizes south handle', () => {
    const result = computeResizeSingle(snap, 's', { x: 0, y: 30 }, { shift: false, alt: false });
    expect(result.height).toBe(130);
    expect(result.width).toBe(100);
  });

  it('resizes se corner', () => {
    const result = computeResizeSingle(snap, 'se', { x: 20, y: 30 }, { shift: false, alt: false });
    expect(result.width).toBe(120);
    expect(result.height).toBe(130);
  });

  it('resizes nw corner — anchors opposite (se) corner', () => {
    const result = computeResizeSingle(snap, 'nw', { x: -20, y: -10 }, { shift: false, alt: false });
    expect(result.width).toBe(120);
    expect(result.height).toBe(110);
    // The se corner should stay fixed — so x+width and y+height should equal originals
    expect(result.x! + result.width!).toBeCloseTo(100);
    expect(result.y! + result.height!).toBeCloseTo(100);
  });

  it('shift preserves aspect ratio on corner handle', () => {
    const result = computeResizeSingle(snap, 'se', { x: 50, y: 0 }, { shift: true, alt: false });
    expect(result.width).toBe(150);
    expect(result.height).toBe(150);
  });

  it('shift preserves aspect ratio on edge handle', () => {
    const wideSnap = { x: 0, y: 0, width: 200, height: 100, rotation: 0 };
    const result = computeResizeSingle(wideSnap, 'e', { x: 100, y: 0 }, { shift: true, alt: false });
    expect(result.width).toBe(300);
    expect(result.height).toBe(150);
  });

  it('alt anchors from center', () => {
    const result = computeResizeSingle(snap, 'e', { x: 50, y: 0 }, { shift: false, alt: true });
    expect(result.width).toBe(200);
    expect(result.x).toBe(-50);
    expect(result.y).toBe(0);
  });

  it('handles 45-degree rotation — projects delta onto local axes', () => {
    const rotatedSnap = { x: 0, y: 0, width: 100, height: 100, rotation: 45 };
    const diag = 50 * Math.SQRT2;
    const result = computeResizeSingle(rotatedSnap, 'e', { x: diag, y: diag }, { shift: false, alt: false });
    // At 45°, a diagonal world delta maps entirely to the local x axis
    expect(result.width).toBeCloseTo(200);
  });

  it('flips and clamps width when dragged past opposite edge', () => {
    const result = computeResizeSingle(snap, 'e', { x: -200, y: 0 }, { shift: false, alt: false });
    // width = 100 + (-200) = -100 → flipped to 100
    expect(result.width).toBe(100);
  });
});

describe('computeScale', () => {
  const startNodes = new Map([
    ['a', { x: 0, y: 0, width: 100, height: 100, rotation: 0 }],
    ['b', { x: 200, y: 0, width: 100, height: 100, rotation: 0 }],
  ]);
  const startBounds = { x: 0, y: 0, width: 300, height: 100 };
  const startCenter = { x: 150, y: 50 };
  const noDescendants = new Map();

  it('scales uniformly from corner handle', () => {
    const result = computeScale(startNodes, startCenter, 'se', { x: 300, y: 100 }, startBounds, noDescendants, { shift: false, alt: false });
    const a = result.get('a')!;
    const b = result.get('b')!;
    expect(a.width).toBeCloseTo(200);
    expect(a.height).toBeCloseTo(200);
    expect(b.width).toBeCloseTo(200);
    expect(b.height).toBeCloseTo(200);
  });

  it('anchors opposite corner by default', () => {
    // se handle → anchor is nw corner (0,0)
    const result = computeScale(startNodes, startCenter, 'se', { x: 300, y: 100 }, startBounds, noDescendants, { shift: false, alt: false });
    const a = result.get('a')!;
    // Node a is at origin, anchor is at origin, so it stays at origin
    expect(a.x).toBeCloseTo(0);
    expect(a.y).toBeCloseTo(0);
  });

  it('alt uses center as pivot', () => {
    const result = computeScale(startNodes, startCenter, 'se', { x: 300, y: 100 }, startBounds, noDescendants, { shift: false, alt: true });
    const a = result.get('a')!;
    const b = result.get('b')!;
    // With center pivot, nodes move symmetrically outward
    expect(a.x).toBeLessThan(0);
    expect(b.x).toBeGreaterThan(200);
  });

  it('scales from horizontal edge handle', () => {
    const result = computeScale(startNodes, startCenter, 'e', { x: 150, y: 0 }, startBounds, noDescendants, { shift: false, alt: false });
    // scale factor = (300 + 150) / 300 = 1.5
    const a = result.get('a')!;
    expect(a.width).toBeCloseTo(150);
    expect(a.height).toBeCloseTo(150);
  });

  it('scales from vertical edge handle', () => {
    const result = computeScale(startNodes, startCenter, 's', { x: 0, y: 100 }, startBounds, noDescendants, { shift: false, alt: false });
    // scale factor = (100 + 100) / 100 = 2
    const a = result.get('a')!;
    expect(a.width).toBeCloseTo(200);
    expect(a.height).toBeCloseTo(200);
  });

  it('clamps scale factor to 0.01 minimum', () => {
    const result = computeScale(startNodes, startCenter, 'e', { x: -1000, y: 0 }, startBounds, noDescendants, { shift: false, alt: false });
    const a = result.get('a')!;
    expect(a.width).toBeGreaterThan(0);
  });

  it('scales descendants', () => {
    const descendants = new Map([
      ['child1', { x: 10, y: 10, width: 50, height: 50, rotation: 0 }],
    ]);
    const result = computeScale(startNodes, startCenter, 'se', { x: 300, y: 100 }, startBounds, descendants, { shift: false, alt: false });
    const child = result.get('child1')!;
    expect(child.width).toBeCloseTo(100);
    expect(child.height).toBeCloseTo(100);
    expect(child.x).toBeCloseTo(20);
    expect(child.y).toBeCloseTo(20);
  });

  it('shift constrains to dominant axis on corner handle', () => {
    // Drag mostly horizontal from se corner
    const result = computeScale(startNodes, startCenter, 'se', { x: 300, y: 10 }, startBounds, noDescendants, { shift: true, alt: false });
    const a = result.get('a')!;
    // sx = (300+300)/300 = 2, sy = (100+10)/100 = 1.1 → picks sx
    expect(a.width).toBeCloseTo(200);
    expect(a.height).toBeCloseTo(200);
  });
});

describe('computeScaleSingle', () => {
  const snap = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

  it('scales uniformly from corner handle', () => {
    const result = computeScaleSingle('a', snap, 'se', { x: 100, y: 100 }, { shift: false, alt: false }, new Map());
    const a = result.get('a')!;
    expect(a.width).toBeCloseTo(200);
    expect(a.height).toBeCloseTo(200);
  });

  it('anchors opposite corner by default', () => {
    const result = computeScaleSingle('a', snap, 'se', { x: 100, y: 100 }, { shift: false, alt: false }, new Map());
    const a = result.get('a')!;
    // nw anchor at (0,0) should stay fixed
    expect(a.x).toBeCloseTo(0);
    expect(a.y).toBeCloseTo(0);
  });

  it('alt uses center as pivot', () => {
    const result = computeScaleSingle('a', snap, 'se', { x: 100, y: 100 }, { shift: false, alt: true }, new Map());
    const a = result.get('a')!;
    expect(a.width).toBeCloseTo(200);
    expect(a.height).toBeCloseTo(200);
    // Center-anchored: node grows symmetrically
    expect(a.x).toBeCloseTo(-50);
    expect(a.y).toBeCloseTo(-50);
  });

  it('scales from horizontal edge handle', () => {
    const result = computeScaleSingle('a', snap, 'e', { x: 50, y: 0 }, { shift: false, alt: false }, new Map());
    const a = result.get('a')!;
    expect(a.width).toBeCloseTo(150);
    expect(a.height).toBeCloseTo(150);
  });

  it('handles rotation — projects delta onto local axes', () => {
    const rotatedSnap = { x: 0, y: 0, width: 100, height: 100, rotation: 90 };
    // At 90°, the south edge faces left in world space, so drag left (x=-100) to enlarge
    const result = computeScaleSingle('a', rotatedSnap, 's', { x: -100, y: 0 }, { shift: false, alt: false }, new Map());
    const a = result.get('a')!;
    expect(a.width).toBeCloseTo(200);
    expect(a.height).toBeCloseTo(200);
  });

  it('scales descendants proportionally', () => {
    const descendants = new Map([
      ['child1', { x: 10, y: 10, width: 50, height: 50, rotation: 0 }],
    ]);
    const result = computeScaleSingle('a', snap, 'se', { x: 100, y: 100 }, { shift: false, alt: false }, descendants);
    const child = result.get('child1')!;
    expect(child.width).toBeCloseTo(100);
    expect(child.height).toBeCloseTo(100);
    expect(child.x).toBeCloseTo(20);
    expect(child.y).toBeCloseTo(20);
  });

  it('clamps scale factor to 0.01 minimum', () => {
    const result = computeScaleSingle('a', snap, 'e', { x: -500, y: 0 }, { shift: false, alt: false }, new Map());
    const a = result.get('a')!;
    expect(a.width).toBeGreaterThan(0);
    expect(a.height).toBeGreaterThan(0);
  });

  it('shift constrains to dominant axis on corner handle', () => {
    // Drag mostly horizontal from se corner
    const result = computeScaleSingle('a', snap, 'se', { x: 100, y: 10 }, { shift: true, alt: false }, new Map());
    const a = result.get('a')!;
    // sx = (100+100)/100 = 2, sy = (100+10)/100 = 1.1 → picks sx since |dx| > |dy|
    expect(a.width).toBeCloseTo(200);
    expect(a.height).toBeCloseTo(200);
  });
});

describe('computeCombinedBounds — orientation comes from the WORLD transform', () => {
  /** The exact AABB of a node's box, mapped through the composed chain. */
  const trueAabb = (
    graph: ReturnType<typeof createStandaloneSceneGraph>,
    id: string,
  ) => {
    const t = graph.getNode(id)!.components.transform;
    const matrix = nodeWorldAffine(graph, id);
    return boundsFromPoints(
      [
        { x: 0, y: 0 },
        { x: t.width, y: 0 },
        { x: t.width, y: t.height },
        { x: 0, y: t.height },
      ].map((corner) => mapAffinePoint(matrix, corner)),
    );
  };

  const expectClose = (
    got: ReturnType<typeof trueAabb>,
    want: ReturnType<typeof trueAabb>,
  ) => {
    (['x', 'y', 'width', 'height'] as const).forEach((key) => {
      expect(got[key]).toBeCloseTo(want[key], 6);
    });
  };

  /** Chain of one frame over one rect; returns the rect's id. */
  const nested = (
    parent: Partial<TransformComponent>,
    child: Partial<TransformComponent>,
  ) => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0, ...parent },
    });
    graph.addNode(frame);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0, ...child },
    });
    graph.addNode(rect, frame.id);
    return { graph, id: rect.id };
  };

  // The incoherence a reviewer flagged: the node's LOCAL skew was paired with
  // its WORLD rotation. Under a SKEWED ANCESTOR the local skew is 0 while the
  // world skew is not, so the old pairing described an unsheared box — the two
  // angles were measured against different axes.
  it('encloses a node whose skew comes entirely from an ancestor', () => {
    const { graph, id } = nested({ skew: 40 }, { x: 20, y: 30, skew: 0 });
    expectClose(computeCombinedBounds(graph, new Set([id])), trueAabb(graph, id));
  });

  it('encloses a node under a rotated ancestor', () => {
    const { graph, id } = nested({ rotation: 35 }, { x: 20, y: 30 });
    expectClose(computeCombinedBounds(graph, new Set([id])), trueAabb(graph, id));
  });

  it('encloses a node whose own skew sits under a rotated ancestor', () => {
    const { graph, id } = nested({ rotation: 25 }, { x: 20, y: 30, skew: 30 });
    expectClose(computeCombinedBounds(graph, new Set([id])), trueAabb(graph, id));
  });

  it('unions several nodes under one rotated ancestor', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 10, y: 10, width: 300, height: 300, rotation: 20 },
    });
    graph.addNode(frame);
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 80, height: 40, rotation: 0 },
    });
    const second = createNode('rect', {
      transform: { x: 150, y: 120, width: 60, height: 90, rotation: 15 },
    });
    graph.addNode(first, frame.id);
    graph.addNode(second, frame.id);

    const want = boundsFromPoints([
      { x: trueAabb(graph, first.id).x, y: trueAabb(graph, first.id).y },
      {
        x: trueAabb(graph, first.id).x + trueAabb(graph, first.id).width,
        y: trueAabb(graph, first.id).y + trueAabb(graph, first.id).height,
      },
      { x: trueAabb(graph, second.id).x, y: trueAabb(graph, second.id).y },
      {
        x: trueAabb(graph, second.id).x + trueAabb(graph, second.id).width,
        y: trueAabb(graph, second.id).y + trueAabb(graph, second.id).height,
      },
    ]);

    expectClose(
      computeCombinedBounds(graph, new Set([first.id, second.id])),
      want,
    );
  });
});

describe('computeRotate', () => {
  it('rotates nodes around center', () => {
    const startNodes = new Map([
      ['a', { x: 0, y: 0, width: 100, height: 100, rotation: 0 }],
    ]);
    const center = { x: 50, y: 50 };
    const startAngle = 0;
    const cursor = { x: 50, y: 0 };
    const result = computeRotate(startNodes, center, startAngle, cursor, false);
    expect(result.get('a')!.rotation).toBeDefined();
  });
});
