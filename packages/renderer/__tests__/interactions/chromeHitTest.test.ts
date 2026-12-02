import { describe, it, expect } from 'vitest';
import {
  cornerHandleScreenPositions,
  hitTestCornerHandles,
  hitTestHandles,
  hitTestLabel,
  type LabelHitInfo,
  type SelectionHitGeometry,
} from '../../src/interactions/helpers/chromeHitTest';
import {
  GRAB_HIT_PADDING,
  CORNER_RADIUS_HANDLE_HIT,
  SELECTION_HANDLE_SIZE,
  SELECTION_ROTATE_ZONE,
} from '../../src/config';
import type { Point, ViewportState } from '@repo/engine/geometry';

// A simple unrotated 100×60 box at screen (10,10). Handles are the 8 named
// screen points; corners carry their outward unit vector for the rotate arc.
function geometry(): SelectionHitGeometry {
  const x = 10;
  const y = 10;
  const w = 100;
  const h = 60;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const corner = (
    px: number,
    py: number,
    position: 'nw' | 'ne' | 'se' | 'sw',
  ) => {
    const dx = px - cx;
    const dy = py - cy;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    return {
      pos: { x: px, y: py },
      outX: dx / len,
      outY: dy / len,
      position,
      scopeIndex: 0,
    };
  };
  return {
    outline: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
    handles: [
      { position: 'nw', screenX: x, screenY: y, scopeIndex: 0 },
      { position: 'ne', screenX: x + w, screenY: y, scopeIndex: 0 },
      { position: 'se', screenX: x + w, screenY: y + h, scopeIndex: 0 },
      { position: 'sw', screenX: x, screenY: y + h, scopeIndex: 0 },
    ],
    corners: [
      corner(x, y, 'nw'),
      corner(x + w, y, 'ne'),
      corner(x + w, y + h, 'se'),
      corner(x, y + h, 'sw'),
    ],
    scopes: [],
  };
}

describe('hitTestHandles', () => {
  it('hits a handle when the point is within the handle radius', () => {
    const hit = hitTestHandles(10, 10, geometry());
    expect(hit).toEqual({ type: 'handle', position: 'nw', scopeIndex: 0 });
  });

  it('returns null when far from any handle or corner', () => {
    const hit = hitTestHandles(60, 40, geometry());
    expect(hit).toBeNull();
  });

  it('detects the rotation arc just outside a corner', () => {
    // Diagonally outward from the nw corner (10,10), past the handle radius
    // but within the rotate zone.
    const offset = SELECTION_HANDLE_SIZE / 2 + SELECTION_ROTATE_ZONE / 2;
    const d = offset / Math.SQRT2;
    const hit = hitTestHandles(10 - d, 10 - d, geometry());
    expect(hit).toEqual({ type: 'rotate', position: 'nw', scopeIndex: 0 });
  });

  it('prefers a handle hit over the rotate arc', () => {
    // Exactly on the corner → handle wins.
    const hit = hitTestHandles(110, 10, geometry());
    expect(hit).toEqual({ type: 'handle', position: 'ne', scopeIndex: 0 });
  });

  it('returns null with no handles and no corners', () => {
    expect(
      hitTestHandles(0, 0, {
        outline: null,
        handles: [],
        corners: [],
        scopes: [],
      }),
    ).toBeNull();
  });
});

const identityViewport: ViewportState = { x: 0, y: 0, scale: 1 };

describe('cornerHandleScreenPositions', () => {
  it('insets each corner by its radius (no rotation, scale 1, no pan)', () => {
    // 100×100 box at world (0,0), radius 30 on every corner. The handle insets
    // 30 world units (= 30 screen px at scale 1) inward from each corner.
    const handles = cornerHandleScreenPositions({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      radii: [30, 30, 30, 30],
      viewport: identityViewport,
    });
    expect(handles).toHaveLength(4);
    // TL (0,0) → inset (+30,+30); BR (100,100) → inset (-30,-30); etc.
    expect(handles[0]).toMatchObject({
      cornerIndex: 0,
      screenX: 30,
      screenY: 30,
    });
    expect(handles[1]).toMatchObject({
      cornerIndex: 1,
      screenX: 70,
      screenY: 30,
    });
    expect(handles[2]).toMatchObject({
      cornerIndex: 2,
      screenX: 70,
      screenY: 70,
    });
    expect(handles[3]).toMatchObject({
      cornerIndex: 3,
      screenX: 30,
      screenY: 70,
    });
  });

  it('floors the inset at 16 screen px for a near-zero radius', () => {
    const handles = cornerHandleScreenPositions({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      radii: [0, 0, 0, 0],
      viewport: identityViewport,
    });
    // 16px floor → TL inset to (16,16).
    expect(handles[0]).toMatchObject({ screenX: 16, screenY: 16 });
  });

  it('clamps the inset at half the smaller dimension (radius cannot exceed it)', () => {
    // 100×40 box, radius 100 → clamped to min(w,h)/2 = 20.
    const handles = cornerHandleScreenPositions({
      x: 0,
      y: 0,
      width: 100,
      height: 40,
      rotation: 0,
      radii: [100, 100, 100, 100],
      viewport: identityViewport,
    });
    // TL (0,0) inset by 20 → (20,20).
    expect(handles[0]).toMatchObject({ screenX: 20, screenY: 20 });
  });

  /**
   * Every other case in this file sits at rotation 0, where the box→world step
   * is the identity and any error in it is invisible. This one turns the box, so
   * the projection is actually exercised: a flipped `sin`, a pivot taken at the
   * box origin instead of its centre, or an inset applied after the turn instead
   * of before all move at least one handle by tens of px.
   *
   * Hand-derived, not recorded. 200×80 box at world (100, 200), turned a quarter
   * clockwise about its centre (200, 240). Distinct radii per corner so no
   * implementation that merely PERMUTES the unturned answer can pass — the four
   * insets are 10 / 20 / 30 / 40, all under the min(w,h)/2 = 40 clamp and over
   * the 16px/scale = 8 floor.
   *
   *   corner 0 (TL): local (10, 10)   → centre-relative (-90, -30)
   *   R(90°) sends (u, v) to (-v, u), so → (30, -90) → world (230, 150)
   *   screen = world × 2 + (5, -7)                    → (465, 293)
   *
   *   corner 1 (TR): local (180, 20)  → (80, -20) → (20, 80)  → (220, 320) → (445, 633)
   *   corner 2 (BR): local (170, 50)  → (70,  10) → (-10, 70) → (190, 310) → (385, 613)
   *   corner 3 (BL): local (40,  40)  → (-60,  0) → (0, -60)  → (200, 180) → (405, 353)
   */
  it('turns the inset points about the box centre before projecting', () => {
    const handles = cornerHandleScreenPositions({
      x: 100,
      y: 200,
      width: 200,
      height: 80,
      rotation: 90,
      radii: [10, 20, 30, 40],
      viewport: { x: 5, y: -7, scale: 2 },
    });

    const expected = [
      [465, 293],
      [445, 633],
      [385, 613],
      [405, 353],
    ] as const;
    for (const [index, [screenX, screenY]] of expected.entries()) {
      expect(handles[index]!.cornerIndex).toBe(index);
      expect(handles[index]!.screenX).toBeCloseTo(screenX, 9);
      expect(handles[index]!.screenY).toBeCloseTo(screenY, 9);
    }
  });

  it('honors the viewport pan + scale in the screen projection', () => {
    const handles = cornerHandleScreenPositions({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      radii: [30, 30, 30, 30],
      viewport: { x: 100, y: 50, scale: 2 },
    });
    // Center world (50,50) → screen (50*2+100, 50*2+50) = (200,150). TL local
    // inset point (-50+30, -50+30) = (-20,-20) world → ×2 screen = (-40,-40).
    expect(handles[0]!.screenX).toBeCloseTo(160, 6);
    expect(handles[0]!.screenY).toBeCloseTo(110, 6);
  });
});

describe('hitTestCornerHandles', () => {
  const handles = cornerHandleScreenPositions({
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    radii: [30, 30, 30, 30],
    viewport: identityViewport,
  });

  it('hits the corner whose handle is within the hit radius', () => {
    expect(hitTestCornerHandles(30, 30, handles)).toEqual({
      type: 'cornerRadius',
      cornerIndex: 0,
    });
    expect(hitTestCornerHandles(70, 70, handles)).toEqual({
      type: 'cornerRadius',
      cornerIndex: 2,
    });
  });

  it('hits at the edge of the hit radius but not beyond it', () => {
    expect(
      hitTestCornerHandles(30 + CORNER_RADIUS_HANDLE_HIT, 30, handles),
    ).toEqual({ type: 'cornerRadius', cornerIndex: 0 });
    expect(
      hitTestCornerHandles(30 + CORNER_RADIUS_HANDLE_HIT + 1, 30, handles),
    ).toBeNull();
  });

  it('returns null far from every handle and with no handles', () => {
    expect(hitTestCornerHandles(50, 50, handles)).toBeNull();
    expect(hitTestCornerHandles(0, 0, [])).toBeNull();
  });
});

describe('hitTestLabel', () => {
  /** The quad an UPRIGHT label of `w × h` painted from its bottom-left occupies. */
  function uprightQuad(
    x: number,
    y: number,
    w: number,
    h: number,
  ): [Point, Point, Point, Point] {
    return [
      { x, y: y - h },
      { x: x + w, y: y - h },
      { x: x + w, y },
      { x, y },
    ];
  }

  const labels: LabelHitInfo[] = [
    { nodeId: 'a', quad: uprightQuad(10, 20, 40, 12) },
  ];

  it('returns the node id and zero distance inside the label quad', () => {
    expect(hitTestLabel(30, 15, labels)).toEqual({ nodeId: 'a', distancePx: 0 });
  });

  it('returns null for a point outside every label', () => {
    expect(hitTestLabel(200, 200, labels)).toBeNull();
  });

  it('accepts a point just outside the text but within the hit padding', () => {
    // 1px inside the left pad (text left edge is 10; padded edge 10 - pad).
    expect(hitTestLabel(10 - (GRAB_HIT_PADDING - 1), 15, labels)).toEqual({
      nodeId: 'a',
      distancePx: GRAB_HIT_PADDING - 1,
    });
  });

  it('rejects a point beyond the hit padding', () => {
    // 1px past the left pad → miss (the padding stays text-scoped, not the box).
    expect(hitTestLabel(10 - (GRAB_HIT_PADDING + 1), 15, labels)).toBeNull();
  });

  it('returns null for an empty label list', () => {
    expect(hitTestLabel(30, 15, [])).toBeNull();
  });

  it('returns the FIRST containing label when quads overlap (front-to-back order)', () => {
    const overlapping: LabelHitInfo[] = [
      { nodeId: 'front', quad: uprightQuad(0, 20, 50, 12) },
      { nodeId: 'back', quad: uprightQuad(0, 20, 50, 12) },
    ];
    expect(hitTestLabel(10, 15, overlapping)?.nodeId).toBe('front');
  });

  it.each([
    { x: 17, nodeId: 'back', distancePx: 0 },
    { x: 18.5, nodeId: 'back', distancePx: 0.5 },
    { x: 19, nodeId: 'front', distancePx: 1 },
    { x: 19.5, nodeId: 'front', distancePx: 0.5 },
    { x: 21, nodeId: 'front', distancePx: 0 },
  ])('picks the nearest visible label at screen x=$x', ({ x, nodeId, distancePx }) => {
    const adjacent: LabelHitInfo[] = [
      { nodeId: 'front', quad: uprightQuad(20, 44, 8, 10) },
      { nodeId: 'back', quad: uprightQuad(10, 44, 8, 10) },
    ];
    expect(hitTestLabel(x, 38, adjacent)).toEqual({ nodeId, distancePx });
  });

  it('follows a TURNED label round its own corners, not the box it fits into', () => {
    // A 40 × 12 label laid along a 45° edge, anchored at the origin: its own
    // rectangle is a thin slanted bar, and the upright box it fits into is a
    // square roughly 37 on a side.
    const c = Math.SQRT1_2;
    const t = { x: c, y: c }; // readable tangent, down-right
    const d = { x: -c, y: c }; // the glyphs' down direction
    const at = (u: number, v: number): Point => ({
      x: t.x * u + d.x * v,
      y: t.y * u + d.y * v,
    });
    const turned: LabelHitInfo[] = [
      { nodeId: 'turned', quad: [at(0, 0), at(40, 0), at(40, 12), at(0, 12)] },
    ];

    // The bar's own middle — a hit.
    const point = at(20, 6);
    const nearby = {
      nodeId: 'nearby',
      quad: uprightQuad(point.x + 3, point.y + 6, 8, 12),
    };
    expect(hitTestLabel(point.x, point.y, [nearby, ...turned])).toEqual({
      nodeId: 'turned',
      distancePx: 0,
    });

    // A corner of the upright box the bar fits into: the old axis-aligned rect
    // would have taken this, and it is 14px clear of the bar's nearest edge —
    // well past the grab padding.
    expect(hitTestLabel(at(40, 0).x, at(0, 12).y, turned)).toBeNull();
  });
});
