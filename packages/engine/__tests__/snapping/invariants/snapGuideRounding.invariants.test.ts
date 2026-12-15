/**
 * Guide shown ⇔ snapped, through the whole-pixel write.
 *
 * A gesture snaps the moving box, then writes whole-pixel positions
 * (`roundTransform`) and revalidates its guides against what it wrote
 * (`reconcileSnapGuides`). Centring a box on a target of the other width
 * parity needs a .5 position, which the write rounds away: the box stays
 * snapped to the nearest pixel, so its guide must stay too. The tolerance
 * the gesture hands over is exactly what its write moved the box by.
 */
import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { roundTransform } from '../../../src/nodes';
import {
  getObjectSnapThreshold,
  getSnapPoints,
  reconcileSnapGuides,
  SnapTargetIndex,
  type SnapAxis,
  type SnapTarget,
} from '../../../src/snapping';

const box = fc.record({
  x: fc.integer({ min: -500, max: 500 }),
  y: fc.integer({ min: -500, max: 500 }),
  width: fc.integer({ min: 1, max: 301 }),
  height: fc.integer({ min: 1, max: 301 }),
});
const targets = fc.array(box, { minLength: 1, maxLength: 4 }).map((boxes) =>
  boxes.map((bounds, index): SnapTarget => ({
    id: `t${index}`,
    kind: 'object',
    bounds,
  })),
);
// A pointer delta lands anywhere: world positions are fractional at any zoom.
const pointerDelta = fc.double({
  min: -40,
  max: 40,
  noNaN: true,
  noDefaultInfinity: true,
});
const zoom = fc.double({ min: 0.1, max: 8, noNaN: true });

const AXES: readonly SnapAxis[] = ['x', 'y'];

describe('snap guides survive the whole-pixel write', () => {
  it.prop([box, targets, pointerDelta, pointerDelta, zoom])(
    'shows a guide on an axis exactly when that axis snapped',
    (start, candidates, dx, dy, scale) => {
      // Aim the moving box near the first target's centre, so centring
      // (the parity-sensitive relation) is exercised on most runs.
      const aim = getSnapPoints(candidates[0]!.bounds);
      const moving = {
        ...start,
        x: aim.centerX - start.width / 2 + dx / 8,
        y: aim.centerY - start.height / 2 + dy / 8,
      };
      const threshold = getObjectSnapThreshold({ x: 0, y: 0, scale });
      const snapped = new SnapTargetIndex(candidates).compute(
        moving,
        threshold,
      );
      const written = roundTransform({ x: snapped.x, y: snapped.y });
      const writeError = {
        x: Math.abs(written.x - snapped.x),
        y: Math.abs(written.y - snapped.y),
      };
      const final = { ...moving, x: written.x, y: written.y };
      const shown = reconcileSnapGuides(final, snapped.guides, writeError);

      for (const axis of AXES) {
        const moved =
          axis === 'x' ? snapped.x !== moving.x : snapped.y !== moving.y;
        const decided = snapped.guides.some((guide) => guide.axis === axis);
        const visible = shown.some((guide) => guide.axis === axis);
        // A snap that moved the box always has a guide to show for it.
        if (moved) expect(decided).toBe(true);
        // The write never takes away a guide the snap decided on.
        expect(visible).toBe(decided);
      }
      // And every guide shown is a real contact, short only by the write.
      const points = getSnapPoints(final);
      for (const guide of shown) {
        const edges =
          guide.axis === 'x'
            ? [points.left, points.centerX, points.right]
            : [points.top, points.centerY, points.bottom];
        const residual = Math.min(
          ...edges.map((edge) => Math.abs(edge - guide.value)),
        );
        expect(residual).toBeLessThanOrEqual(writeError[guide.axis] + 1e-6);
      }
    },
  );

  it('keeps the guide when centring needs half a pixel', () => {
    // 100 wide centred on 101 wide: x = 0.5, written as 1 (or 0).
    const target: SnapTarget = {
      id: 'wide',
      kind: 'object',
      bounds: { x: 0, y: 200, width: 101, height: 40 },
    };
    const moving = { x: 0.6, y: 0, width: 100, height: 40 };
    const snapped = new SnapTargetIndex([target]).compute(moving, 5, {
      allowedAxes: ['x'],
    });
    expect(snapped.x).toBeCloseTo(0.5, 9);
    const written = roundTransform({ x: snapped.x });
    const shown = reconcileSnapGuides(
      { ...moving, x: written.x },
      snapped.guides,
      { x: Math.abs(written.x - snapped.x), y: 0 },
    );
    expect(shown).toEqual([
      expect.objectContaining({ axis: 'x', value: 50.5, sourceId: 'wide' }),
    ]);
    // Without the write's own error, an exact check still refuses it.
    expect(
      reconcileSnapGuides({ ...moving, x: written.x }, snapped.guides),
    ).toEqual([]);
  });
});
