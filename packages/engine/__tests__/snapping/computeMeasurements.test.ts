import { describe, expect, it } from 'vitest';
import { computeMeasurements } from '../../src/snapping/computeMeasurements';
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

describe('computeMeasurements', () => {
  it('returns nothing with no targets', () => {
    expect(
      computeMeasurements({ x: 0, y: 0, width: 10, height: 10 }, []),
    ).toEqual([]);
  });

  it('measures the gap to a sibling on the left (opposite edges)', () => {
    // Moving box left edge at x=100; sibling's right edge at x=40. Gap = 60.
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const targets = [target('sib', 0, 10, 40, 30)]; // right=40, vertical 10..40
    const result = computeMeasurements(moving, targets);
    const left = result.find((m) => m.side === 'left');
    expect(left).toBeDefined();
    expect(left!.distance).toBe(60);
    expect(left!.x1).toBe(40); // sibling right edge
    expect(left!.x2).toBe(100); // moving left edge
    // Horizontal segment at the vertical-overlap center: overlap 10..40 → 25.
    expect(left!.y1).toBe(25);
    expect(left!.y2).toBe(25);
    expect(left!.targetId).toBe('sib');
  });

  it('measures the gap to a sibling on the right', () => {
    const moving = { x: 0, y: 0, width: 50, height: 50 };
    const targets = [target('sib', 80, 0, 20, 50)]; // left=80
    const right = computeMeasurements(moving, targets).find(
      (m) => m.side === 'right',
    );
    expect(right).toBeDefined();
    expect(right!.distance).toBe(30); // 80 - 50
    expect(right!.x1).toBe(50);
    expect(right!.x2).toBe(80);
  });

  it('measures top and bottom gaps', () => {
    const moving = { x: 0, y: 100, width: 50, height: 50 }; // top=100, bottom=150
    const targets = [
      target('above', 0, 0, 50, 40), // bottom=40 → top gap 60
      target('below', 0, 200, 50, 30), // top=200 → bottom gap 50
    ];
    const result = computeMeasurements(moving, targets);
    const top = result.find((m) => m.side === 'top');
    const bottom = result.find((m) => m.side === 'bottom');
    expect(top!.distance).toBe(60);
    expect(top!.y1).toBe(40);
    expect(top!.y2).toBe(100);
    expect(bottom!.distance).toBe(50);
    expect(bottom!.y1).toBe(150);
    expect(bottom!.y2).toBe(200);
  });

  it('picks the NEAREST sibling among several on the same side', () => {
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const targets = [
      target('far', 0, 0, 20, 50), // right=20, gap 80
      target('near', 0, 0, 70, 50), // right=70, gap 30 (nearer)
    ];
    const left = computeMeasurements(moving, targets).find(
      (m) => m.side === 'left',
    )!;
    expect(left.targetId).toBe('near');
    expect(left.distance).toBe(30);
  });

  it('skips a target with no perpendicular-span overlap', () => {
    // Sibling sits to the left but its vertical span (200..240) does not overlap
    // the moving box (0..50), so no LEFT measurement is produced.
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const targets = [target('disjoint', 0, 200, 40, 40)];
    expect(computeMeasurements(moving, targets)).toEqual([]);
  });

  it('skips a flush sibling (gap 0) so the real positive gap to the parent wins', () => {
    // Moving box left=100. A sibling sits FLUSH on the left (its right edge == 100,
    // gap 0) AND a parent encloses the box (parent.left=0, positive gap 100). The
    // flush sibling must NOT mask the real measurement: LEFT should be the positive
    // gap to the parent, and no degenerate zero-length segment is emitted.
    const moving = { x: 100, y: 50, width: 100, height: 100 }; // left=100
    const targets = [
      target('flush', 50, 50, 50, 100), // right=100 → gap 0 (flush)
      target('parent', 0, 0, 300, 300), // left=0 → gap 100
    ];
    const result = computeMeasurements(moving, targets);
    const left = result.find((m) => m.side === 'left')!;
    expect(left).toBeDefined();
    expect(left.targetId).toBe('parent');
    expect(left.distance).toBe(100);
    expect(left.x1).toBe(0); // parent inner-left
    // No zero-length segment is ever emitted.
    expect(result.every((m) => m.distance > 0)).toBe(true);
  });

  it('measures to a parent that encloses the box (same-side inner edges)', () => {
    // Parent encloses the box: its left edge (x=0) is the LEFT measurement, its
    // right edge (x=300) is the RIGHT measurement.
    const moving = { x: 50, y: 50, width: 100, height: 100 }; // left=50 right=150
    const targets = [target('parent', 0, 0, 300, 300)]; // left=0 right=300
    const result = computeMeasurements(moving, targets);
    const left = result.find((m) => m.side === 'left')!;
    const right = result.find((m) => m.side === 'right')!;
    expect(left.x1).toBe(0); // parent inner-left
    expect(left.distance).toBe(50);
    expect(right.x2).toBe(300); // parent inner-right
    expect(right.distance).toBe(150);
  });
});
