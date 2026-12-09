import { describe, it, expect } from 'vitest';
import {
  angleToPenpotPoints,
  penpotPointsToAngle,
  gradientTransformToPenpotPoints,
  penpotPointsToGradientTransform,
  type PenpotGradientPoints,
} from '../../../src/convert/penpot/gradient';

describe('angleToPenpotPoints', () => {
  it('0° runs bottom→top: start (0.5, 1), end (0.5, 0)', () => {
    const p = angleToPenpotPoints(0);
    expect(p.startX).toBeCloseTo(0.5);
    expect(p.startY).toBeCloseTo(1);
    expect(p.endX).toBeCloseTo(0.5);
    expect(p.endY).toBeCloseTo(0);
  });

  it('90° runs left→right: start (0, 0.5), end (1, 0.5)', () => {
    const p = angleToPenpotPoints(90);
    expect(p.startX).toBeCloseTo(0);
    expect(p.startY).toBeCloseTo(0.5);
    expect(p.endX).toBeCloseTo(1);
    expect(p.endY).toBeCloseTo(0.5);
  });

  it('all endpoints stay box-normalized within [0, 1]', () => {
    for (const a of [0, 45, 90, 135, 180, 225, 270, 315]) {
      const p = angleToPenpotPoints(a);
      for (const v of [p.startX, p.startY, p.endX, p.endY]) {
        expect(v).toBeGreaterThanOrEqual(-1e-9);
        expect(v).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });
});

describe('penpotPointsToAngle', () => {
  it.each([0, 90, 180, 270])(
    'recovers the angle from angleToPenpotPoints(%i)',
    (a) => {
      // Round-trip: float noise + 0/360 wrap → tolerant compare to 1 decimal place.
      expect(penpotPointsToAngle(angleToPenpotPoints(a))).toBeCloseTo(a, 1);
    },
  );

  it('normalizes into [0, 360): 0° round-trips to ~0, not 360', () => {
    expect(penpotPointsToAngle(angleToPenpotPoints(0))).toBeCloseTo(0, 1);
  });

  it('reads a known vertical top→bottom gradient as 180°', () => {
    // The canonical .d.ts example: start (0.5, 0), end (0.5, 1).
    expect(
      penpotPointsToAngle({ startX: 0.5, startY: 0, endX: 0.5, endY: 1 }),
    ).toBeCloseTo(180, 1);
  });
});

describe('gradientTransform ⟺ penpot handles', () => {
  const expectPointsClose = (
    a: PenpotGradientPoints,
    b: PenpotGradientPoints,
  ) => {
    expect(a.startX).toBeCloseTo(b.startX, 5);
    expect(a.startY).toBeCloseTo(b.startY, 5);
    expect(a.endX).toBeCloseTo(b.endX, 5);
    expect(a.endY).toBeCloseTo(b.endY, 5);
  };

  it('round-trips handles → transform → handles for several axes', () => {
    const cases: PenpotGradientPoints[] = [
      { startX: 0, startY: 0.5, endX: 1, endY: 0.5 }, // horizontal
      { startX: 0.5, startY: 1, endX: 0.5, endY: 0 }, // vertical (bottom→top)
      { startX: 0.1, startY: 0.2, endX: 0.8, endY: 0.7 }, // diagonal
    ];
    for (const p of cases) {
      const t = penpotPointsToGradientTransform(p);
      const result = gradientTransformToPenpotPoints(t);
      expectPointsClose(result.points, p);
      // A canonical (shear-free) transform round-trips faithfully → reports no loss.
      expect(result.exact).toBe(true);
    }
  });

  it('the derived transform maps the start handle to u=0 and the end handle to u=1', () => {
    const p: PenpotGradientPoints = {
      startX: 0.1,
      startY: 0.2,
      endX: 0.8,
      endY: 0.7,
    };
    const [a, b, c] = penpotPointsToGradientTransform(p);
    const u = (x: number, y: number) => a * x + b * y + c;
    expect(u(p.startX, p.startY)).toBeCloseTo(0, 5);
    expect(u(p.endX, p.endY)).toBeCloseTo(1, 5);
  });

  it('degrades a near-singular transform to the box diagonal (never throws) and reports the loss', () => {
    const collapsed = gradientTransformToPenpotPoints([0, 0, 0, 0, 0, 0]);
    expect(collapsed.points).toEqual({
      startX: 0.5,
      startY: 1,
      endX: 0.5,
      endY: 0,
    });
    // A collapsed gradient has no faithful axis — the loss is reported, never silent.
    expect(collapsed.exact).toBe(false);
  });

  it('reports exact:false for a sheared transform (penpot cannot hold shear) — never silent', () => {
    // Row0 carries a shear (m01 = 0.5); penpot's axis+implied-perpendicular model
    // drops it. The map still yields axis-aligned handles, but the loss is reported.
    const sheared = gradientTransformToPenpotPoints([1, 0.5, 0, 0, 1, 0]);
    expect(sheared.exact).toBe(false);
  });
});
