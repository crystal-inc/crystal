import { describe, expect, it } from 'vitest';
import type { Measurement } from '@repo/engine/snapping';
import {
  collectMeasurementChrome,
  MEASURE_RED,
} from '../../../src/render-core/chrome/collectMeasurementChrome';
import { CONTAINER_LABEL_GAP_PX } from '../../../src/config';

describe('collectMeasurementChrome', () => {
  it('returns empty arrays for no measurements', () => {
    expect(collectMeasurementChrome([])).toEqual({ measureLines: [], labels: [] });
  });

  it('maps a measurement to a segment with both end-ticks', () => {
    const m: Measurement = {
      side: 'left',
      x1: 40,
      y1: 25,
      x2: 100,
      y2: 25,
      distance: 60,
      targetId: 'sib',
    };
    const { measureLines } = collectMeasurementChrome([m]);
    expect(measureLines).toEqual([
      { x1: 40, y1: 25, x2: 100, y2: 25, startTick: true, endTick: true },
    ]);
  });

  it('emits a red distance number anchored at the segment midpoint', () => {
    const m: Measurement = {
      side: 'top',
      x1: 90,
      y1: 14,
      x2: 90,
      y2: 50,
      distance: 36,
      targetId: 'above',
    };
    const { labels } = collectMeasurementChrome([m]);
    expect(labels).toHaveLength(1);
    const label = labels[0]!;
    expect(label.text).toBe('36');
    expect(label.color).toBe(MEASURE_RED);
    expect(label.anchorX).toBe(90); // midpoint x
    expect(label.anchorY).toBe(32); // midpoint y (14..50)
  });

  it('places the number upright above the segment, whatever the segment does', () => {
    // A VERTICAL segment. The number reads along world +x and is lifted along
    // world -y (screen up) all the same — a measurement is upright by rule, not
    // by following the thing it measures. `start` puts the anchor at the number's
    // left edge, which is the midpoint-anchored placement it has always had.
    const m: Measurement = {
      side: 'top',
      x1: 90,
      y1: 14,
      x2: 90,
      y2: 50,
      distance: 36,
      targetId: 'above',
    };
    const label = collectMeasurementChrome([m]).labels[0]!;
    expect(label.tangentX).toBe(1);
    expect(label.tangentY).toBe(0);
    expect(label.normalX).toBe(0);
    expect(label.normalY).toBe(-1);
    expect(label.gapPx).toBe(CONTAINER_LABEL_GAP_PX);
    expect(label.align).toBe('start');
    expect(label.kind).toBe('text');
  });

  it('rounds the distance for the number text', () => {
    const m: Measurement = {
      side: 'right',
      x1: 0,
      y1: 0,
      x2: 12.6,
      y2: 0,
      distance: 12.6,
      targetId: 't',
    };
    expect(collectMeasurementChrome([m]).labels[0]!.text).toBe('13');
  });

  it('produces one segment + one label per measurement', () => {
    const ms: Measurement[] = [
      { side: 'left', x1: 0, y1: 0, x2: 10, y2: 0, distance: 10, targetId: 'a' },
      { side: 'right', x1: 20, y1: 0, x2: 40, y2: 0, distance: 20, targetId: 'b' },
      { side: 'top', x1: 5, y1: 0, x2: 5, y2: 30, distance: 30, targetId: 'c' },
    ];
    const { measureLines, labels } = collectMeasurementChrome(ms);
    expect(measureLines).toHaveLength(3);
    expect(labels).toHaveLength(3);
  });
});
