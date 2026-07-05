import { describe, expect, it } from 'vitest';
import { computeAltMeasure } from '../../src/snapping/computeAltMeasure';
import type { Bounds } from '../../src/geometry/types';

const b = (x: number, y: number, width: number, height: number): Bounds => ({ x, y, width, height });

describe('computeAltMeasure', () => {
  it('measures the H gap when the hovered box is to the right', () => {
    // selected left=0 right=50; hovered left=80 → H gap 30. Vertically aligned.
    const selected = b(0, 0, 50, 50);
    const hovered = b(80, 0, 40, 50);
    const result = computeAltMeasure(selected, hovered);
    const h = result.find((m) => m.y1 === m.y2);
    expect(h).toBeDefined();
    expect(h!.distance).toBe(30);
    expect(h!.x1).toBe(50); // selected right
    expect(h!.x2).toBe(80); // hovered left
    // Vertical-overlap center: both span 0..50 → 25.
    expect(h!.y1).toBe(25);
  });

  it('measures the H gap when the hovered box is to the left', () => {
    const selected = b(100, 0, 50, 50);
    const hovered = b(0, 0, 40, 50); // right = 40 → gap 60
    const h = computeAltMeasure(selected, hovered).find((m) => m.y1 === m.y2);
    expect(h).toBeDefined();
    expect(h!.distance).toBe(60);
    expect(h!.x1).toBe(40); // hovered right
    expect(h!.x2).toBe(100); // selected left
  });

  it('measures the V gap when the hovered box is below', () => {
    const selected = b(0, 0, 50, 50);
    const hovered = b(0, 90, 50, 30); // top = 90 → V gap 40
    const v = computeAltMeasure(selected, hovered).find((m) => m.x1 === m.x2);
    expect(v).toBeDefined();
    expect(v!.distance).toBe(40);
    expect(v!.y1).toBe(50); // selected bottom
    expect(v!.y2).toBe(90); // hovered top
    expect(v!.x1).toBe(25); // horizontal-overlap center
  });

  it('emits both H and V gaps for a diagonal offset', () => {
    const selected = b(0, 0, 50, 50);
    const hovered = b(80, 100, 40, 40); // right+below
    const result = computeAltMeasure(selected, hovered);
    const h = result.find((m) => m.y1 === m.y2);
    const v = result.find((m) => m.x1 === m.x2);
    expect(h).toBeDefined();
    expect(v).toBeDefined();
    expect(h!.distance).toBe(30); // 80 - 50
    expect(v!.distance).toBe(50); // 100 - 50
  });

  it('omits the H line when the boxes overlap horizontally (zero gap)', () => {
    // Horizontally overlapping; only a vertical gap remains.
    const selected = b(0, 0, 50, 50);
    const hovered = b(20, 90, 50, 30); // x-spans overlap 20..50
    const result = computeAltMeasure(selected, hovered);
    expect(result.find((m) => m.y1 === m.y2)).toBeUndefined();
    expect(result.find((m) => m.x1 === m.x2)).toBeDefined();
  });

  it('returns nothing when the boxes overlap on both axes (contained / intersecting)', () => {
    const selected = b(0, 0, 100, 100);
    const hovered = b(20, 20, 40, 40); // fully contained
    expect(computeAltMeasure(selected, hovered)).toEqual([]);
  });

  it('carries both end-ticks via the standard measure-line shape', () => {
    const selected = b(0, 0, 50, 50);
    const hovered = b(80, 0, 40, 50);
    const h = computeAltMeasure(selected, hovered).find((m) => m.y1 === m.y2)!;
    expect(h.startTick).toBe(true);
    expect(h.endTick).toBe(true);
  });
});
