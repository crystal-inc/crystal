import { describe, expect, it } from 'vitest';
import {
  getRotatedCornersWorld,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  boxLabelBounds,
  labelQuadContains,
  projectBoxLabelPlacement,
  resolveBoxLabelPlacement,
  resolveBoxLabelPlacementFromCorners,
  resolveOppositeBoxLabelPlacement,
  type OrientedLabelBox,
} from '../../../src/rendering/helpers/boxLabelPlacement';
import {
  layoutContainerLabels,
  type ContainerLabelColors,
} from '../../../src/rendering/helpers/containerLabelLayout';
import { hitTestLabel } from '../../../src/interactions/helpers/chromeHitTest';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';
import { GRAB_HIT_PADDING } from '../../../src/config';

/**
 * The shared box-label placement model: which visual edge a label sits on, where
 * along it, which way it reads, and the screen quad paint / collision / hit
 * testing all share.
 *
 * The angle matrix and the boundary sweep are here as named examples; the
 * generated invariants live beside them in `invariants/`.
 */

const SQUARE: OrientedLabelBox = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
  skew: 0,
};

const IDENTITY_VIEWPORT = { x: 0, y: 0, scale: 1 };

const TOP_START = { side: 'top', align: 'start', gapPx: 6 } as const;
const TOP_CENTER = { side: 'top', align: 'center', gapPx: 8 } as const;

function turned(rotation: number, box: OrientedLabelBox = SQUARE): OrientedLabelBox {
  return { ...box, rotation };
}

function corners(box: OrientedLabelBox): Point[] {
  return getRotatedCornersWorld(
    box.x,
    box.y,
    box.width,
    box.height,
    box.rotation,
    box.skew,
  );
}

function expectPointClose(actual: Point, expected: Point, precision = 6): void {
  expect(actual.x).toBeCloseTo(expected.x, precision);
  expect(actual.y).toBeCloseTo(expected.y, precision);
}

const HALF_PI = Math.PI / 2;

describe('resolveBoxLabelPlacement — the unrotated familiar placement', () => {
  it('anchors a top/start label on the local top edge at its top-left corner', () => {
    const placement = resolveBoxLabelPlacement(SQUARE, TOP_START);

    expect(placement).not.toBeNull();
    expect(placement!.edgeIndex).toBe(0);
    expectPointClose(placement!.anchor, { x: 0, y: 0 });
    expectPointClose(placement!.tangent, { x: 1, y: 0 });
    expectPointClose(placement!.normal, { x: 0, y: -1 });
    expect(placement!.angleRad).toBeCloseTo(0, 12);
    expect(placement!.edgeLength).toBeCloseTo(100, 12);
    expect(placement!.gapPx).toBe(6);
    expect(placement!.align).toBe('start');
  });

  it('anchors a bottom/center label at the bottom-edge midpoint, reading left to right', () => {
    const placement = resolveBoxLabelPlacement(SQUARE, {
      side: 'bottom',
      align: 'center',
      gapPx: 8,
    });

    expect(placement).not.toBeNull();
    expect(placement!.edgeIndex).toBe(2);
    expectPointClose(placement!.anchor, { x: 50, y: 100 });
    // The raw local-bottom edge runs BR → BL (right to left); keep-upright
    // reverses it so the text still reads left to right.
    expectPointClose(placement!.tangent, { x: 1, y: 0 });
    expectPointClose(placement!.normal, { x: 0, y: 1 });
    expect(placement!.angleRad).toBeCloseTo(0, 12);
  });

  it('resolves start / center / end as distinct anchors along the readable tangent', () => {
    const start = resolveBoxLabelPlacement(SQUARE, TOP_START)!;
    const center = resolveBoxLabelPlacement(SQUARE, { ...TOP_START, align: 'center' })!;
    const end = resolveBoxLabelPlacement(SQUARE, { ...TOP_START, align: 'end' })!;

    expectPointClose(start.anchor, { x: 0, y: 0 });
    expectPointClose(center.anchor, { x: 50, y: 0 });
    expectPointClose(end.anchor, { x: 100, y: 0 });
  });

  it('serves any requested visual side through the same contract', () => {
    const right = resolveBoxLabelPlacement(SQUARE, {
      side: 'right',
      align: 'end',
      gapPx: 4,
    })!;
    const left = resolveBoxLabelPlacement(SQUARE, {
      side: 'left',
      align: 'center',
      gapPx: 4,
    })!;

    expect(right.edgeIndex).toBe(1);
    expectPointClose(right.normal, { x: 1, y: 0 });
    expect(left.edgeIndex).toBe(3);
    expectPointClose(left.normal, { x: -1, y: 0 });
    expectPointClose(left.anchor, { x: 0, y: 50 });
  });
});

describe('resolveBoxLabelPlacement — the rotation matrix', () => {
  /**
   * The measured edge each angle resolves to for `top`, and which corner of the
   * ORIGINAL local box that edge's readable start lands on. Corner names are
   * indices into `getRotatedCornersWorld` (TL, TR, BR, BL).
   */
  const MATRIX: { rotation: number; edgeIndex: number; startCorner: number }[] = [
    { rotation: 0, edgeIndex: 0, startCorner: 0 },
    { rotation: 45, edgeIndex: 0, startCorner: 0 },
    { rotation: -45, edgeIndex: 0, startCorner: 0 },
    { rotation: 90, edgeIndex: 3, startCorner: 3 },
    { rotation: -90, edgeIndex: 1, startCorner: 1 },
    { rotation: 135, edgeIndex: 2, startCorner: 2 },
    { rotation: -135, edgeIndex: 1, startCorner: 1 },
    { rotation: 180, edgeIndex: 2, startCorner: 2 },
  ];

  for (const { rotation, edgeIndex, startCorner } of MATRIX) {
    it(`at ${rotation}° the name and badge read upright on opposite edges`, () => {
      const box = turned(rotation);
      const placement = resolveBoxLabelPlacement(box, TOP_START)!;

      expect(placement).not.toBeNull();
      expect(placement.edgeIndex).toBe(edgeIndex);
      expectPointClose(placement.anchor, corners(box)[startCorner]!);
      // The chosen edge's outward normal is the most upward of the four.
      expect(placement.normal.y).toBeLessThan(0);
      // Never upside down.
      expect(placement.angleRad).toBeGreaterThan(-HALF_PI);
      expect(placement.angleRad).toBeLessThanOrEqual(HALF_PI);

      const badge = resolveOppositeBoxLabelPlacement(box, TOP_CENTER)!;

      expect(badge).not.toBeNull();
      expect(badge.edgeIndex).toBe((edgeIndex + 2) % 4);
      expect(badge.align).toBe('center');
      expect(badge.angleRad).toBeGreaterThan(-HALF_PI);
      expect(badge.angleRad).toBeLessThanOrEqual(HALF_PI);
    });
  }

  it('pairs the name and badge on opposite edges at an exact diagonal tie, which a second bottom contest would not', () => {
    const box = turned(45);
    const name = resolveBoxLabelPlacement(box, TOP_START)!;
    const paired = resolveOppositeBoxLabelPlacement(box, TOP_CENTER)!;
    const independent = resolveBoxLabelPlacement(box, {
      side: 'bottom',
      align: 'center',
      gapPx: 8,
    })!;

    expect(paired.edgeIndex).toBe((name.edgeIndex + 2) % 4);
    // The tie-break runs in logical edge order for BOTH contests, so an
    // independently resolved bottom edge is NOT the opposite of the top one —
    // which is exactly why the pair is derived from one contest.
    expect(independent.edgeIndex).not.toBe(paired.edgeIndex);
  });
});

describe('resolveBoxLabelPlacement — edge-selection and readability boundaries', () => {
  const EPSILON_DEG = 0.001;

  for (const boundary of [45, 135, -45, -135]) {
    it(`resolves deterministically across the ${boundary}° tie`, () => {
      const before = resolveBoxLabelPlacement(turned(boundary - EPSILON_DEG), TOP_START)!;
      const at = resolveBoxLabelPlacement(turned(boundary), TOP_START)!;
      const after = resolveBoxLabelPlacement(turned(boundary + EPSILON_DEG), TOP_START)!;

      for (const placement of [before, at, after]) {
        expect(placement.angleRad).toBeGreaterThan(-HALF_PI);
        expect(placement.angleRad).toBeLessThanOrEqual(HALF_PI);
        expect(placement.normal.y).toBeLessThan(0);
      }
      // The tie resolves to ONE of its two neighbours, never to a third edge.
      expect([before.edgeIndex, after.edgeIndex]).toContain(at.edgeIndex);
    });
  }

  /**
   * The other half of the boundary claim. Above: the placement resolves
   * deterministically either side of a tie. Here: whichever way it resolves,
   * the three things built on it are ONE rectangle.
   *
   * They are three because they are reached by three different routes. The
   * collision pass compares `bounds.aabb`; the click target is `bounds.quad`,
   * which `hitTestLabel` measures against; and render-core is handed the WORLD
   * placement on the chrome wire and projects it itself at draw time. Only the
   * first two come out of one call — the third is re-derived here the way the
   * renderer derives it, from the record that actually goes over the wire, so
   * this asserts that nothing the layout pass did to the rectangle is invisible
   * to the thing painting it. A gap applied in world units, an offset added
   * after projection, a second viewport: each would show up as the two quads
   * parting company.
   *
   * A boundary is where to ask, because it is where the chosen edge is least
   * stable and an inconsistency has the most room to hide.
   */
  const BOUNDARY_VIEWPORT = { x: 137, y: -62, scale: 1.75 };
  const CHARACTER_WIDTH_PX = 8;
  const labelMeasure = (text: string, fontSize: number) => ({
    width: text.length * CHARACTER_WIDTH_PX,
    height: fontSize,
  });
  const LABEL_COLORS: ContainerLabelColors = {
    ordinary: { idle: 0x555555, active: 0x0d99ff },
    component: { idle: 0x7b61ff, active: 0x7b61ff },
  };
  const NO_PRESENCE: PresenceProvider = {
    getLocalPresence: () => null,
    getRemotePresences: () => new Map(),
    setLocalPresence: () => {},
    subscribe: () => () => {},
  } as unknown as PresenceProvider;

  const boundaryEdges = [
    { boundary: 45, edges: [0, 0, 3] },
    { boundary: 135, edges: [3, 2, 2] },
    { boundary: -45, edges: [1, 0, 0] },
    { boundary: -135, edges: [2, 1, 1] },
  ] as const;

  for (const { boundary, edges } of boundaryEdges) {
    it(`keeps paint, collision and hit testing together across the ${boundary}° tie`, () => {
      const graph = createStandaloneSceneGraph();
      try {
        const node = createTestNode('frame', {
          transform: {
            x: 40,
            y: 25,
            width: 300,
            height: 150,
            rotation: 0,
            skew: 0,
          },
        });
        node.name = 'Boundary frame';
        graph.addNode(node);
        const { id: nodeId } = node;
        for (const [index, offset] of [
          -EPSILON_DEG,
          0,
          EPSILON_DEG,
        ].entries()) {
          const rotation = boundary + offset;
          graph.updateComponent(nodeId, 'transform', { rotation });
          const labels = layoutContainerLabels({
            graph,
            presence: NO_PRESENCE,
            worldTransformCache: new WorldTransformCache(),
            viewport: BOUNDARY_VIEWPORT,
            selectedIds: new Set<string>(),
            hoveredId: null,
            colors: LABEL_COLORS,
            pill: { background: 0, border: 0, ink: 0 },
            measure: labelMeasure,
          });
          expect(
            labels.map((label) => label.nodeId),
            `at ${rotation}°`,
          ).toEqual([nodeId]);
          const label = labels[0]!;
          const edge = edges[index]!;
          expect(label.placement.edgeIndex, `at ${rotation}°`).toBe(edge);
          // Local edges differ by 90°. Fold the authored angle onto the
          // readable half-turn so a stale placement fails even on the same edge.
          const angle = ((rotation + edge * 90 + 270) % 180) - 90;
          expect(label.placement.angleRad, `at ${rotation}°`).toBeCloseTo(
            (angle * Math.PI) / 180,
            9,
          );

          // What render-core paints: the wire record, carried to screen the way
          // the renderer carries it, and filled with the text that was measured.
          const painted = boxLabelBounds(
            projectBoxLabelPlacement(label.placement, BOUNDARY_VIEWPORT),
            labelMeasure(label.text, label.fontSize),
          );

          // 1 — the click target IS the painted rectangle, corner for corner.
          for (let corner = 0; corner < 4; corner++) {
            expectPointClose(
              label.bounds.quad[corner]!,
              painted.quad[corner]!,
              9,
            );
          }

          // 2 — the collision box is exactly that rectangle's extent, no more.
          const xs = painted.quad.map((p) => p.x);
          const ys = painted.quad.map((p) => p.y);
          expect(label.bounds.aabb.x).toBeCloseTo(Math.min(...xs), 9);
          expect(label.bounds.aabb.y).toBeCloseTo(Math.min(...ys), 9);
          expect(label.bounds.aabb.width).toBeCloseTo(
            Math.max(...xs) - Math.min(...xs),
            9,
          );
          expect(label.bounds.aabb.height).toBeCloseTo(
            Math.max(...ys) - Math.min(...ys),
            9,
          );

          // 3 — and the hit test agrees with it: the middle of what is painted
          // selects the frame.
          const hitTargets = [{ nodeId, quad: label.bounds.quad }];
          const centre = {
            x: xs.reduce((sum, x) => sum + x, 0) / 4,
            y: ys.reduce((sum, y) => sum + y, 0) / 4,
          };
          expect(hitTestLabel(centre.x, centre.y, hitTargets)).toBe(nodeId);

          // Paint is the slanted quad. Its click target additionally forgives
          // ten screen pixels, so nearby AABB corners can legitimately hit it.
          const { x, y, width, height } = label.bounds.aabb;
          const boxCorners = [
            { x, y },
            { x: x + width, y },
            { x: x + width, y: y + height },
            { x, y: y + height },
          ];
          for (const corner of boxCorners)
            expect(labelQuadContains(label.bounds.quad, corner, 0)).toBe(false);
          // Probe just inside/outside the padded top edge in its own frame.
          const [topLeft, topRight, , bottomLeft] = label.bounds.quad;
          const edgeHeight = Math.hypot(
            bottomLeft.x - topLeft.x,
            bottomLeft.y - topLeft.y,
          );
          const normal = {
            x: (bottomLeft.x - topLeft.x) / edgeHeight,
            y: (bottomLeft.y - topLeft.y) / edgeHeight,
          };
          const midpoint = {
            x: (topLeft.x + topRight.x) / 2,
            y: (topLeft.y + topRight.y) / 2,
          };
          for (const [padding, expected] of [
            [GRAB_HIT_PADDING - 1, nodeId],
            [GRAB_HIT_PADDING + 1, null],
          ] as const) {
            expect(
              hitTestLabel(
                midpoint.x - normal.x * padding,
                midpoint.y - normal.y * padding,
                hitTargets,
              ),
            ).toBe(expected);
          }
        }
      } finally {
        graph.destroy();
      }
    });
  }

  it('keeps a vertical edge reading downward at exactly +90°, and flips it at -90°', () => {
    // A box whose local top edge runs straight DOWN the screen reads +90°.
    const down = resolveBoxLabelPlacement(turned(90, { ...SQUARE, height: 10 }), {
      side: 'right',
      align: 'start',
      gapPx: 6,
    })!;
    expect(down.angleRad).toBeCloseTo(HALF_PI, 9);

    // The opposite edge would read -90°; keep-upright turns it into +90°.
    const up = resolveBoxLabelPlacement(turned(90, { ...SQUARE, height: 10 }), {
      side: 'left',
      align: 'start',
      gapPx: 6,
    })!;
    expect(up.angleRad).toBeCloseTo(HALF_PI, 9);
  });

  it('reverses start and end with the tangent when keep-upright flips it', () => {
    // At 180° the local top edge runs right-to-left, so it is reversed.
    const box = turned(180);
    const start = resolveBoxLabelPlacement(box, { side: 'bottom', align: 'start', gapPx: 6 })!;
    const end = resolveBoxLabelPlacement(box, { side: 'bottom', align: 'end', gapPx: 6 })!;

    expect(start.edgeIndex).toBe(0);
    // Reading left to right, `start` is the leftmost end of the chosen edge.
    expect(start.anchor.x).toBeLessThan(end.anchor.x);
  });
});

describe('resolveBoxLabelPlacement — sheared and degenerate boxes', () => {
  it('takes its normal perpendicular to the SHEARED edge, not to the unsheared axis', () => {
    const sheared: OrientedLabelBox = { ...SQUARE, skew: 20 };
    const left = resolveBoxLabelPlacement(sheared, {
      side: 'left',
      align: 'center',
      gapPx: 6,
    })!;

    const [tl, , , bl] = corners(sheared);
    // The left edge is BL → TL; a shear tilts it off vertical.
    expect(tl!.x).not.toBeCloseTo(bl!.x, 6);
    expect(left.tangent.x * left.normal.x + left.tangent.y * left.normal.y).toBeCloseTo(0, 12);
    expect(Math.hypot(left.normal.x, left.normal.y)).toBeCloseTo(1, 12);
    // The anchor is the midpoint of the real, tilted edge.
    expectPointClose(left.anchor, { x: (tl!.x + bl!.x) / 2, y: (tl!.y + bl!.y) / 2 });
  });

  it('returns null when no edge has length', () => {
    expect(
      resolveBoxLabelPlacement({ ...SQUARE, width: 0, height: 0 }, TOP_START),
    ).toBeNull();
  });

  it('returns null for a non-finite box', () => {
    expect(
      resolveBoxLabelPlacement({ ...SQUARE, width: Number.NaN }, TOP_START),
    ).toBeNull();
  });

  it('still places on the surviving edges of a zero-width box', () => {
    const placement = resolveBoxLabelPlacement({ ...SQUARE, width: 0 }, TOP_START);
    expect(placement).not.toBeNull();
    expect([1, 3]).toContain(placement!.edgeIndex);
  });
});

describe('projectBoxLabelPlacement', () => {
  it('translates by the pan and scales the edge budget, leaving directions and metrics alone', () => {
    const world = resolveBoxLabelPlacement(turned(30), TOP_START)!;
    const screen = projectBoxLabelPlacement(world, { x: 40, y: -25, scale: 2 });

    expectPointClose(screen.anchor, {
      x: world.anchor.x * 2 + 40,
      y: world.anchor.y * 2 - 25,
    });
    expectPointClose(screen.tangent, world.tangent);
    expectPointClose(screen.normal, world.normal);
    expect(screen.angleRad).toBe(world.angleRad);
    expect(screen.gapPx).toBe(world.gapPx);
    expect(screen.edgeLengthPx).toBeCloseTo(world.edgeLength * 2, 9);
  });
});

describe('boxLabelBounds', () => {
  it('puts a top/start label above the edge, starting at the anchor', () => {
    const placement = projectBoxLabelPlacement(
      resolveBoxLabelPlacement(SQUARE, TOP_START)!,
      IDENTITY_VIEWPORT,
    );
    const { quad, aabb } = boxLabelBounds(placement, { width: 40, height: 12 });

    // Text sits in [-6-12, -6] above the top edge, from x = 0 to x = 40.
    expect(aabb.x).toBeCloseTo(0, 9);
    expect(aabb.y).toBeCloseTo(-18, 9);
    expect(aabb.width).toBeCloseTo(40, 9);
    expect(aabb.height).toBeCloseTo(12, 9);
    for (const point of quad) {
      // Every corner is at least the gap outside the edge.
      const outward =
        (point.x - placement.anchor.x) * placement.normal.x +
        (point.y - placement.anchor.y) * placement.normal.y;
      expect(outward).toBeGreaterThanOrEqual(6 - 1e-9);
    }
  });

  it('centres a bottom/center badge on the edge midpoint, below the box', () => {
    const placement = projectBoxLabelPlacement(
      resolveBoxLabelPlacement(SQUARE, { side: 'bottom', align: 'center', gapPx: 8 })!,
      IDENTITY_VIEWPORT,
    );
    const { aabb } = boxLabelBounds(placement, { width: 60, height: 14 });

    expect(aabb.x).toBeCloseTo(20, 9);
    expect(aabb.y).toBeCloseTo(108, 9);
    expect(aabb.width).toBeCloseTo(60, 9);
    expect(aabb.height).toBeCloseTo(14, 9);
  });

  it('stays bounded when the label has no width, and does not claim the whole line it sits on', () => {
    // A name edited down to nothing measures zero wide. The quad collapses to a
    // segment, and a containment rule that drops the constraints it can no
    // longer state would answer `true` all the way up and down the canvas —
    // an invisible strip stealing every click on that line.
    const placement = projectBoxLabelPlacement(
      resolveBoxLabelPlacement(SQUARE, TOP_START)!,
      IDENTITY_VIEWPORT,
    );
    const { quad } = boxLabelBounds(placement, { width: 0, height: 11 });

    expect(labelQuadContains(quad, { x: 0, y: -12 }, 5)).toBe(true);
    expect(labelQuadContains(quad, { x: 0, y: 1000 }, 5)).toBe(false);
    expect(labelQuadContains(quad, { x: 0, y: -100000 }, 5)).toBe(false);
    expect(labelQuadContains(quad, { x: 20, y: -12 }, 5)).toBe(false);
  });

  it('claims nothing beyond the padding when the label has no size at all', () => {
    const placement = projectBoxLabelPlacement(
      resolveBoxLabelPlacement(SQUARE, TOP_START)!,
      IDENTITY_VIEWPORT,
    );
    const { quad } = boxLabelBounds(placement, { width: 0, height: 0 });

    expect(labelQuadContains(quad, { x: 0, y: -6 }, 5)).toBe(true);
    expect(labelQuadContains(quad, { x: 99999, y: -99999 }, 5)).toBe(false);
    expect(labelQuadContains(quad, { x: 0, y: 400 }, 5)).toBe(false);
  });

  it('forgives the padding around a turned label in the label’s own frame', () => {
    const placement = projectBoxLabelPlacement(
      resolveBoxLabelPlacement(turned(45), TOP_START)!,
      IDENTITY_VIEWPORT,
    );
    const { quad } = boxLabelBounds(placement, { width: 60, height: 12 });
    const centre = {
      x: (quad[0].x + quad[2].x) / 2,
      y: (quad[0].y + quad[2].y) / 2,
    };

    expect(labelQuadContains(quad, centre, 0)).toBe(true);
    // A step along the text stays inside; the same step across it leaves.
    const along = { x: quad[1].x - quad[0].x, y: quad[1].y - quad[0].y };
    const unit = Math.hypot(along.x, along.y);
    expect(
      labelQuadContains(
        quad,
        { x: centre.x + (along.x / unit) * 25, y: centre.y + (along.y / unit) * 25 },
        0,
      ),
    ).toBe(true);
    expect(
      labelQuadContains(
        quad,
        { x: centre.x - (along.y / unit) * 20, y: centre.y + (along.x / unit) * 20 },
        0,
      ),
    ).toBe(false);
  });

  it('rotates the quad with the edge and reports its axis-aligned bounds', () => {
    const placement = projectBoxLabelPlacement(
      resolveBoxLabelPlacement(turned(30), TOP_START)!,
      IDENTITY_VIEWPORT,
    );
    const { quad, aabb } = boxLabelBounds(placement, { width: 40, height: 12 });

    const xs = quad.map((p) => p.x);
    const ys = quad.map((p) => p.y);
    expect(aabb.x).toBeCloseTo(Math.min(...xs), 9);
    expect(aabb.y).toBeCloseTo(Math.min(...ys), 9);
    expect(aabb.width).toBeCloseTo(Math.max(...xs) - Math.min(...xs), 9);
    expect(aabb.height).toBeCloseTo(Math.max(...ys) - Math.min(...ys), 9);
    // A tilted label's quad is genuinely tilted — wider than the text itself.
    expect(aabb.width).toBeGreaterThan(40);
  });
});


it.each([0, 45, 90, 180, -60])('placed affine corners share the label rule at %s degrees', (rotation) => {
  const box = { x: 10, y: 20, width: 120, height: 80, rotation, skew: 30 };
  const corners = getRotatedCornersWorld(box.x, box.y, box.width, box.height, rotation, box.skew);
  const request = { side: 'top', align: 'start', gapPx: 8 } as const;
  expect(resolveBoxLabelPlacementFromCorners(corners, request)).toEqual(resolveBoxLabelPlacement(box, request));
});
