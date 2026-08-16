import { describe, it, expect } from 'vitest';
import { nodeShapeHit } from '../../src/scene/shapeHit';
import { createNode } from '../../src/nodes/factory';
import { nodeLocalAffine } from '../../src/geometry/affine';
import { perSideValue, uniformValue } from '@repo/shared';
import type { BaseNode } from '../../src/nodes/types';

function hitAt(node: BaseNode, x: number, y: number) {
  return nodeShapeHit(node, nodeLocalAffine(node), { x, y });
}

const SQUARE = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

describe('nodeShapeHit — the shape, not the box around it', () => {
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

  it('claims an extent that covers the shape wherever the shape reaches', () => {
    const rect = createNode('rect', {
      transform: { ...SQUARE, rotation: 45 },
    });
    const { extent } = hitAt(rect, 50, 50)!;
    const half = (100 * Math.SQRT2) / 2;
    expect(extent.x).toBeCloseTo(50 - half, 6);
    expect(extent.y).toBeCloseTo(50 - half, 6);
    expect(extent.width).toBeCloseTo(2 * half, 6);
    expect(extent.height).toBeCloseTo(2 * half, 6);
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
      expect(nodeShapeHit(node, affine, world)?.hit).toBe(false);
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

describe('nodeShapeHit — stroke widens it, effects do not', () => {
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

    expect(nodeShapeHit(turned, affine, above)?.hit).toBe(true);
    expect(nodeShapeHit(turned, affine, below)?.hit).toBe(false);
    // Both probes are inside the extent, so the extent alone cannot be what
    // separates them.
    const { extent } = nodeShapeHit(turned, affine, above)!;
    for (const probe of [above, below]) {
      expect(probe.x).toBeGreaterThanOrEqual(extent.x);
      expect(probe.x).toBeLessThanOrEqual(extent.x + extent.width);
      expect(probe.y).toBeGreaterThanOrEqual(extent.y);
      expect(probe.y).toBeLessThanOrEqual(extent.y + extent.height);
    }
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

describe('nodeShapeHit — nodes that draw no contour of their own', () => {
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

describe('nodeShapeHit — a path node brings its own fill rule', () => {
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

describe('nodeShapeHit — a rounded rectangle is round', () => {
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
