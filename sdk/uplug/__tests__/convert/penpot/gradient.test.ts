import { describe, it, expect } from 'vitest';
import { angleToPenpotPoints, penpotPointsToAngle } from '../../../src/convert/penpot/gradient';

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
  it.each([0, 90, 180, 270])('recovers the angle from angleToPenpotPoints(%i)', (a) => {
    // Round-trip: float noise + 0/360 wrap → tolerant compare to 1 decimal place.
    expect(penpotPointsToAngle(angleToPenpotPoints(a))).toBeCloseTo(a, 1);
  });

  it('normalizes into [0, 360): 0° round-trips to ~0, not 360', () => {
    expect(penpotPointsToAngle(angleToPenpotPoints(0))).toBeCloseTo(0, 1);
  });

  it('reads a known vertical top→bottom gradient as 180°', () => {
    // The canonical .d.ts example: start (0.5, 0), end (0.5, 1).
    expect(penpotPointsToAngle({ startX: 0.5, startY: 0, endX: 0.5, endY: 1 })).toBeCloseTo(180, 1);
  });
});
