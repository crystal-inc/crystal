import { describe, expect, it } from 'vitest';
import { computeEqualSpacing } from '../../src/snapping/computeEqualSpacing';
import type { SnapTarget } from '../../src/snapping/types';

const target = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
): SnapTarget => ({
  kind: 'object',
  id,
  bounds: { x, y, width, height },
});

describe('computeEqualSpacing', () => {
  it('returns nothing with no targets', () => {
    expect(
      computeEqualSpacing({ x: 0, y: 0, width: 10, height: 10 }, []),
    ).toEqual([]);
  });

  it('returns nothing when only one neighbor exists on an axis', () => {
    // A single left neighbor: no right gap to compare against → no equal spacing.
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const targets = [target('left', 0, 0, 40, 50)]; // right=40, left gap 60
    expect(computeEqualSpacing(moving, targets)).toEqual([]);
  });

  it('emits two equal-marked X segments when left gap equals right gap', () => {
    // Moving box left=100 right=150. Left neighbor right=40 → left gap 60.
    // Right neighbor left=210 → right gap 60. Equal → matched.
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const targets = [
      target('left', 0, 0, 40, 50), // right = 40
      target('right', 210, 0, 30, 50), // left = 210
    ];
    const result = computeEqualSpacing(moving, targets);
    const xSegs = result.filter((s) => s.y1 === s.y2);
    expect(xSegs.length).toBe(2);
    for (const s of xSegs) {
      expect(s.equal).toBe(true);
      expect(s.distance).toBe(60);
    }
    // Left segment spans neighbor-right(40) → moving-left(100).
    const left = xSegs.find((s) => s.x1 === 40 && s.x2 === 100);
    expect(left).toBeDefined();
    // Right segment spans moving-right(150) → neighbor-left(210).
    const right = xSegs.find((s) => s.x1 === 150 && s.x2 === 210);
    expect(right).toBeDefined();
  });

  it('does not match when the two gaps differ beyond epsilon', () => {
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const targets = [
      target('left', 0, 0, 40, 50), // left gap 60
      target('right', 220, 0, 30, 50), // right gap 70
    ];
    expect(computeEqualSpacing(moving, targets)).toEqual([]);
  });

  it('matches within the epsilon tolerance', () => {
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const targets = [
      target('left', 0, 0, 40, 50), // left gap 60
      target('right', 210.4, 0, 30, 50), // right gap 60.4
    ];
    const result = computeEqualSpacing(moving, targets, 0.5);
    expect(result.length).toBe(2);
    expect(result.every((s) => s.equal)).toBe(true);
  });

  it('emits two equal-marked Y segments when top gap equals bottom gap', () => {
    // Moving box top=100 bottom=150. Top neighbor bottom=40 → top gap 60.
    // Bottom neighbor top=210 → bottom gap 60.
    const moving = { x: 0, y: 100, width: 50, height: 50 };
    const targets = [
      target('top', 0, 0, 50, 40), // bottom = 40
      target('bottom', 0, 210, 50, 30), // top = 210
    ];
    const result = computeEqualSpacing(moving, targets);
    const ySegs = result.filter((s) => s.x1 === s.x2);
    expect(ySegs.length).toBe(2);
    for (const s of ySegs) {
      expect(s.equal).toBe(true);
      expect(s.distance).toBe(60);
    }
    const top = ySegs.find((s) => s.y1 === 40 && s.y2 === 100);
    expect(top).toBeDefined();
    const bottom = ySegs.find((s) => s.y1 === 150 && s.y2 === 210);
    expect(bottom).toBeDefined();
  });

  it('requires perpendicular-span overlap (a non-overlapping neighbor is ignored)', () => {
    // Right neighbor is vertically disjoint from the moving box → no X gap to it.
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const targets = [
      target('left', 0, 0, 40, 50), // left gap 60, overlaps
      target('right', 210, 200, 30, 50), // disjoint vertical span
    ];
    expect(computeEqualSpacing(moving, targets)).toEqual([]);
  });

  it('skips zero gaps (touching neighbors are not an equal-spacing affordance)', () => {
    // Both neighbors flush against the moving box → gaps are 0; not a useful cue.
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const targets = [
      target('left', 0, 0, 100, 50), // right = 100 = moving left → gap 0
      target('right', 150, 0, 30, 50), // left = 150 = moving right → gap 0
    ];
    expect(computeEqualSpacing(moving, targets)).toEqual([]);
  });
});
