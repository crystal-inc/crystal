import { describe, it, expect } from 'vitest';
import { nodeHitContour, nodeShapeDistance } from '../../src/scene/shapeHit';
import { createNode } from '../../src/nodes/factory';
import { nodeLocalAffine } from '../../src/geometry/affine';
import { perSideValue, uniformValue } from '@repo/shared';
import type { BaseNode } from '../../src/nodes/types';

/**
 * `nodeShapeDistance` answers with a NUMBER — how far the pointer is from the
 * shape. Every reading below that only cares whether the pointer is ON the
 * shape asks for it at reach zero, where the distance and the old yes/no are
 * the same statement.
 */
function hitAt(node: BaseNode, x: number, y: number) {
  const distance = nodeShapeDistance(node, nodeLocalAffine(node), { x, y }, 0);
  return distance === null ? null : { hit: distance === 0 };
}

/** The unbounded measurement, for the readings that are about the number. */
function distanceAt(node: BaseNode, x: number, y: number): number | null {
  return nodeShapeDistance(node, nodeLocalAffine(node), { x, y });
}

const SQUARE = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

describe('nodeShapeDistance — the shape, not the box around it', () => {
  it('refuses the empty corner beside a rotated rectangle', () => {
    const rect = createNode('rect', {
      transform: { ...SQUARE, rotation: 45 },
    });
    // A 100×100 square turned 45° about its centre (50,50) spans roughly
    // [-20.7, 120.7] on each axis. Its own centre is still on it; the corner of
    // that bounding box is empty canvas.
    expect(hitAt(rect, 50, 50)?.hit).toBe(true);
    expect(hitAt(rect, 5, 5)?.hit).toBe(false);
    expect(hitAt(rect, 95, 95)?.hit).toBe(false);
    // The turned corners ARE on it, and they lie outside the unturned box.
    expect(hitAt(rect, 50, -18)?.hit).toBe(true);
    expect(hitAt(rect, 50, 118)?.hit).toBe(true);
  });

  it('measures how far a point is from a rotated rectangle, not from its box', () => {
    const rect = createNode('rect', {
      transform: { ...SQUARE, rotation: 45 },
    });
    // A 100×100 square turned 45° about (50,50) is a diamond whose upper-left
    // edge lies on x + y = 100 − 50·√2. The corner of the box it occupies is
    // that far from the edge, along the diagonal.
    const edge = 100 - 50 * Math.SQRT2;
    expect(distanceAt(rect, 50, 50)).toBe(0);
    expect(distanceAt(rect, 5, 5)).toBeCloseTo((edge - 10) / Math.SQRT2, 6);
    // Two units out along that edge's own normal is two units away.
    const off = edge / 2 - 2 * Math.SQRT1_2;
    expect(distanceAt(rect, off, off)).toBeCloseTo(2, 6);
  });

  it('follows a translated and skewed frame rather than an axis-aligned box', () => {
    const node = createNode('ellipse', {
      transform: { x: 200, y: 100, width: 80, height: 40, rotation: 30, skew: 12 },
    });
    // The ellipse's own centre, wherever the frame has carried it.
    const centre = { x: 200 + 40, y: 100 + 20 };
    expect(hitAt(node, centre.x, centre.y)?.hit).toBe(true);
    // The four corners of the node's own box are outside an inscribed ellipse,
    // and stay outside once the box is turned and sheared.
    const affine = nodeLocalAffine(node);
    for (const [lx, ly] of [[0, 0], [80, 0], [80, 40], [0, 40]] as const) {
      const world = {
        x: affine.a * lx + affine.c * ly + affine.tx,
        y: affine.b * lx + affine.d * ly + affine.ty,
      };
      expect(nodeShapeDistance(node, affine, world, 0)).toBeGreaterThan(0);
    }
  });

  it('holds a rectangle with no fill at all, and one that is fully transparent', () => {
    const rect = createNode('rect', { transform: SQUARE });
    const bare: BaseNode = {
      ...rect,
      components: { ...rect.components, fills: { fills: [] } },
    };
    const invisible: BaseNode = {
      ...rect,
      components: {
        ...rect.components,
        fills: {
          fills: [
            {
              paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 0 } },
              opacity: 0,
              visible: false,
            },
          ],
        },
      },
    };
    expect(hitAt(bare, 50, 50)?.hit).toBe(true);
    expect(hitAt(invisible, 50, 50)?.hit).toBe(true);
  });

  it('is clickable along a hairline’s stroke and not beyond it', () => {
    const line = createNode('line', {
      transform: { x: 0, y: 50, width: 200, height: 1, rotation: 0 },
    });
    // The default 1-unit centred stroke reaches half a unit either side of the
    // segment the line draws down its own middle.
    expect(hitAt(line, 100, 50.5)?.hit).toBe(true);
    expect(hitAt(line, 100, 50.9)?.hit).toBe(true);
    expect(hitAt(line, 100, 52)?.hit).toBe(false);
    expect(hitAt(line, 205, 50.5)?.hit).toBe(false);
  });
});

describe('nodeShapeDistance — stroke widens it, effects do not', () => {
  function withStroke(position: 'inside' | 'center' | 'outside', weight: number): BaseNode {
    const rect = createNode('rect', { transform: SQUARE });
    return {
      ...rect,
      components: {
        ...rect.components,
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
              weight: uniformValue(weight),
              opacity: 1,
              position,
              visible: true,
            },
          ],
        },
      },
    };
  }

  it('is clickable where a thick stroke is drawn', () => {
    const outside = withStroke('outside', 10);
    expect(hitAt(outside, 108, 50)?.hit).toBe(true);
    expect(hitAt(outside, 112, 50)?.hit).toBe(false);

    const centred = withStroke('center', 10);
    expect(hitAt(centred, 103, 50)?.hit).toBe(true);
    expect(hitAt(centred, 108, 50)?.hit).toBe(false);

    const inside = withStroke('inside', 10);
    expect(hitAt(inside, 101, 50)?.hit).toBe(false);
  });

  function topBorderOnly(rotation: number): BaseNode {
    const rect = createNode('rect', { transform: { ...SQUARE, rotation } });
    return {
      ...rect,
      components: {
        ...rect.components,
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
              weight: perSideValue({ top: 20, right: 0, bottom: 0, left: 0 }),
              opacity: 1,
              position: 'outside',
              visible: true,
            },
          ],
        },
      },
    };
  }

  it('keeps a per-side stroke’s reach asymmetric once the element is turned', () => {
    // Turned 45°, "above the top edge" is a direction in the element's own
    // frame, not on the canvas — and the element's world bounding box now
    // contains plenty of room the border does not reach.
    const turned = topBorderOnly(45);
    const affine = nodeLocalAffine(turned);
    const at = (lx: number, ly: number) => ({
      x: affine.a * lx + affine.c * ly + affine.tx,
      y: affine.b * lx + affine.d * ly + affine.ty,
    });
    const above = at(50, -10);
    const below = at(50, 110);

    // Both probes are 10 units off the outline — the SAME distance from the
    // shape as a bare contour — so only the side each one sits on can separate
    // them, and it does: the border is drawn above and nowhere else.
    expect(nodeShapeDistance(turned, affine, above)).toBe(0);
    expect(nodeShapeDistance(turned, affine, below)).toBeCloseTo(10, 6);
  });

  it('keeps a per-side stroke’s reach asymmetric', () => {
    const topOnly = topBorderOnly(0);
    // Drawn above, so clickable above.
    expect(hitAt(topOnly, 50, -15)?.hit).toBe(true);
    expect(hitAt(topOnly, 50, -25)?.hit).toBe(false);
    // Drawn nowhere else, so clickable nowhere else — the widest side does not
    // become a halo on the three sides that carry no border at all.
    expect(hitAt(topOnly, 50, 115)?.hit).toBe(false);
    expect(hitAt(topOnly, 115, 50)?.hit).toBe(false);
    expect(hitAt(topOnly, -15, 50)?.hit).toBe(false);
    // Nor diagonally off a corner, where only the top edge is near.
    expect(hitAt(topOnly, -10, -10)?.hit).toBe(false);
  });

  it('measures from the border on the side that has one, and from the outline elsewhere', () => {
    const topOnly = topBorderOnly(0);
    // 25 above the top edge with a 20-unit border under it: 5 to go.
    expect(distanceAt(topOnly, 50, -25)).toBeCloseTo(5, 6);
    // 15 below the bottom edge, where no border is drawn: 15 — the widest
    // side's reach is not a halo the other three sides get for free.
    expect(distanceAt(topOnly, 50, 115)).toBeCloseTo(15, 6);
    expect(distanceAt(topOnly, 115, 50)).toBeCloseTo(15, 6);
    // Diagonally off the border's own corner, it is the straight line to that
    // corner — 9 to the left of it and 12 above it is 15 away, not 12.
    expect(distanceAt(topOnly, -9, -32)).toBeCloseTo(15, 6);
  });

  it('ignores an invisible stroke', () => {
    const node = withStroke('outside', 10);
    const hidden: BaseNode = {
      ...node,
      components: {
        ...node.components,
        strokes: { strokes: [{ ...node.components.strokes!.strokes[0]!, visible: false }] },
      },
    };
    expect(hitAt(hidden, 108, 50)?.hit).toBe(false);
  });

  it('is not enlarged one unit by a drop shadow or a blur', () => {
    const rect = createNode('rect', { transform: SQUARE });
    const shadowed: BaseNode = {
      ...rect,
      components: {
        ...rect.components,
        effects: {
          effects: [
            {
              type: 'dropShadow',
              visible: true,
              color: { r: 0, g: 0, b: 0, a: 1 },
              offset: { x: 20, y: 20 },
              radius: 30,
              spread: 10,
            },
            { type: 'blur', visible: true, radius: 40 },
          ],
        },
      },
    };
    expect(hitAt(shadowed, 101, 50)?.hit).toBe(false);
    expect(hitAt(shadowed, 99, 50)?.hit).toBe(true);
    expect(hitAt(shadowed, 105, 105)?.hit).toBe(false);
  });
});

describe('nodeShapeDistance — a reach the caller forgives', () => {
  it('follows a turned element round its own drawn edges', () => {
    const rect = createNode('rect', { transform: { ...SQUARE, rotation: 45 } });
    const affine = nodeLocalAffine(rect);
    // The diamond's upper-left edge lies on x + y = 100 − 50·√2; stepping along
    // the diagonal moves a point off it by cos45 of the step.
    const edge = 100 - 50 * Math.SQRT2;
    const at = (away: number) => {
      const c = edge / 2 - away * Math.SQRT1_2;
      return { x: c, y: c };
    };
    expect(nodeShapeDistance(rect, affine, at(4), 5)).toBeLessThanOrEqual(5);
    expect(nodeShapeDistance(rect, affine, at(6), 5)).toBeGreaterThan(5);
    // The empty corner of the box it occupies is well beyond that reach, even
    // though it is well inside the box.
    expect(nodeShapeDistance(rect, affine, { x: 5, y: 5 }, 5)).toBeGreaterThan(5);
  });

  it('measures a hairline from the stroke it draws', () => {
    const line = createNode('line', {
      transform: { x: 0, y: 50, width: 200, height: 1, rotation: 0 },
    });
    // The 1-unit centred stroke paints half a unit either side of the segment
    // down the line's middle, so four units below that band is four away.
    expect(distanceAt(line, 100, 55)).toBeCloseTo(4, 6);
  });

  it('reports Infinity rather than a number past the reach it was asked about', () => {
    const rect = createNode('rect', { transform: SQUARE });
    const affine = nodeLocalAffine(rect);
    expect(nodeShapeDistance(rect, affine, { x: 108, y: 50 }, 10)).toBeCloseTo(8, 6);
    expect(nodeShapeDistance(rect, affine, { x: 108, y: 50 }, 5)).toBe(Infinity);
  });
});

describe('nodeShapeDistance — nodes that draw no contour of their own', () => {
  it('has nothing to say about text, which keeps its box', () => {
    const text = createNode('text', { transform: SQUARE });
    expect(hitAt(text, 50, 50)).toBeNull();
    expect(hitAt(text, 500, 500)).toBeNull();
  });

  it('has nothing to say about a slice or a group', () => {
    expect(hitAt(createNode('slice', { transform: SQUARE }), 50, 50)).toBeNull();
    expect(hitAt(createNode('group', { transform: SQUARE }), 50, 50)).toBeNull();
  });

  it('has nothing to say about an instance, which draws its resolved subtree', () => {
    const frame = createNode('frame', { transform: SQUARE });
    const instance: BaseNode = {
      ...frame,
      components: {
        ...frame.components,
        instance: { componentSetId: 'set-1', variantId: 'variant-1' },
      },
    };
    expect(hitAt(frame, 50, 50)?.hit).toBe(true);
    expect(hitAt(instance, 50, 50)).toBeNull();
  });
});

/**
 * `nodeHitContour` is the ONE gate. `nodeShapeDistance` measures through it and
 * the hover outline draws what it returns, so the shape a click lands on and
 * the shape the outline traces are the same shape by construction rather than
 * by two lists of types staying in step. These readings hold the two together:
 * wherever the distance has nothing to say, the contour is absent as well.
 */
describe('nodeHitContour — the one gate both the click and the outline read', () => {
  it('is the shape as drawn, in the node own space', () => {
    const rect = createNode('rect', { transform: SQUARE });
    const contour = nodeHitContour(rect)!;
    expect(contour.subPaths).toHaveLength(1);
    expect(
      contour.subPaths[0]!.vertices.map((v) => [v.x, v.y]),
    ).toEqual([
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ]);
    expect(contour.bounds).toEqual({
      minX: 0,
      minY: 0,
      maxX: 100,
      maxY: 100,
    });
  });

  it('rounds a corner where the node asks for one', () => {
    const rounded = createNode('rect', {
      transform: SQUARE,
      cornerRadius: { cornerRadius: uniformValue(20) },
    });
    const vertices = nodeHitContour(rounded)!.subPaths[0]!.vertices;
    expect(vertices).toHaveLength(8);
    expect(vertices.some((v) => v.x === 0 && v.y === 0)).toBe(false);
  });

  it('is absent when the shape cannot be measured at all', () => {
    // An authored or imported path can carry a coordinate that is not a number.
    // There is no contour there to measure a click against or to trace an
    // outline along, and both consumers need the same answer.
    const broken = createNode('path', {
      transform: SQUARE,
      path: {
        subPaths: [
          {
            closed: true,
            vertices: [
              { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
              { x: Number.NaN, y: 10, handleIn: null, handleOut: null, vertexType: 'straight' },
              { x: 10, y: 10, handleIn: null, handleOut: null, vertexType: 'straight' },
            ],
          },
        ],
        fillRule: 'nonzero',
      },
    });
    expect(nodeHitContour(broken)).toBeNull();
    expect(distanceAt(broken, 5, 5)).toBeNull();
  });

  it('is absent exactly where the distance has nothing to say', () => {
    const frame = createNode('frame', { transform: SQUARE });
    const instance: BaseNode = {
      ...frame,
      components: {
        ...frame.components,
        instance: { componentSetId: 'set-1', variantId: 'variant-1' },
      },
    };
    const nodes: BaseNode[] = [
      createNode('rect', { transform: SQUARE }),
      createNode('ellipse', { transform: SQUARE }),
      createNode('star', { transform: SQUARE }),
      createNode('text', { transform: SQUARE }),
      createNode('slice', { transform: SQUARE }),
      createNode('group', { transform: SQUARE }),
      frame,
      instance,
    ];
    for (const node of nodes) {
      expect([node.type, nodeHitContour(node) === null]).toEqual([
        node.type,
        distanceAt(node, 50, 50) === null,
      ]);
    }
  });
});

describe('nodeShapeDistance — a path node brings its own fill rule', () => {
  /** A 100×100 ring with a 40×40 ring inside it, wound the SAME way — so which
   *  rule the node carries is the only thing that decides whether the middle is
   *  a hole. */
  function ringedPath(fillRule: 'nonzero' | 'evenodd'): BaseNode {
    const ring = (points: readonly (readonly [number, number])[]) => ({
      closed: true,
      vertices: points.map(([x, y]) => ({
        x,
        y,
        handleIn: null,
        handleOut: null,
        vertexType: 'straight' as const,
      })),
    });
    return createNode('path', {
      transform: SQUARE,
      path: {
        fillRule,
        subPaths: [
          ring([[0, 0], [100, 0], [100, 100], [0, 100]]),
          ring([[30, 30], [70, 30], [70, 70], [30, 70]]),
        ],
      },
    });
  }

  it('passes a click through its hole under evenodd and holds it under nonzero', () => {
    // ONE probe, ONE geometry, TWO rules, TWO answers — which is what makes the
    // node's own `fillRule` the thing being read, rather than the maths that
    // consumes it.
    expect(hitAt(ringedPath('evenodd'), 50, 50)?.hit).toBe(false);
    expect(hitAt(ringedPath('nonzero'), 50, 50)?.hit).toBe(true);
  });

  it('is solid between the rings whichever rule it carries', () => {
    // Guards the reading above against a node that simply stopped being hittable.
    expect(hitAt(ringedPath('evenodd'), 10, 50)?.hit).toBe(true);
    expect(hitAt(ringedPath('nonzero'), 10, 50)?.hit).toBe(true);
  });
});

describe('nodeShapeDistance — a rounded rectangle is round', () => {
  it('refuses the square corner a radius has cut away', () => {
    const rect = createNode('rect', { transform: SQUARE });
    const rounded: BaseNode = {
      ...rect,
      components: { ...rect.components, cornerRadius: { cornerRadius: uniformValue(40) } },
    };
    expect(hitAt(rounded, 2, 2)?.hit).toBe(false);
    expect(hitAt(rounded, 12, 12)?.hit).toBe(true);
    expect(hitAt(rounded, 50, 2)?.hit).toBe(true);
  });
});
