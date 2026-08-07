import { describe, it, expect } from 'vitest';
import {
  computeResize,
  computeResizeSingle,
  computeRotate,
  computeScale,
  computeScaleSingle,
  getRotatedCornersWorld,
} from '../../src/geometry/transform';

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

  it('keeps opposite sides parallel when sheared', () => {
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
