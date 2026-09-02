import { describe, expect, it } from 'vitest';
import type { AltMeasureLine, EqualSpacingSegment } from '@repo/engine/snapping';
import {
  collectAltMeasureChrome,
  collectEqualSpacingChrome,
  MEASURE_MAGENTA,
  MEASURE_RED,
} from '../../../src/render-core/chrome/collectMeasurementChrome';

describe('collectEqualSpacingChrome', () => {
  it('returns empty arrays for no segments', () => {
    expect(collectEqualSpacingChrome([])).toEqual({ measureLines: [], labels: [] });
  });

  it('maps each segment to an equal-marked measure line with both end-ticks', () => {
    const seg: EqualSpacingSegment = {
      x1: 40,
      y1: 25,
      x2: 100,
      y2: 25,
      distance: 60,
      targetId: 'a',
      equal: true,
    };
    const { measureLines } = collectEqualSpacingChrome([seg]);
    expect(measureLines).toEqual([
      { x1: 40, y1: 25, x2: 100, y2: 25, startTick: true, endTick: true, equalMark: true },
    ]);
  });

  it('emits a MAGENTA distance number at the segment midpoint', () => {
    const seg: EqualSpacingSegment = {
      x1: 40,
      y1: 25,
      x2: 100,
      y2: 25,
      distance: 60,
      targetId: 'a',
      equal: true,
    };
    const { labels } = collectEqualSpacingChrome([seg]);
    expect(labels).toHaveLength(1);
    expect(labels[0]!.text).toBe('60');
    // Equal-spacing markers read as ONE magenta set (segment + `=` + number) to
    // distinguish them from plain red distance measurements.
    expect(labels[0]!.color).toBe(MEASURE_MAGENTA);
    expect(labels[0]!.color).not.toBe(MEASURE_RED);
    expect(labels[0]!.anchorX).toBe(70); // midpoint x
    expect(labels[0]!.anchorY).toBe(25);
    // Upright and lifted, exactly like a plain red measurement number.
    expect(labels[0]!.tangentX).toBe(1);
    expect(labels[0]!.normalY).toBe(-1);
    expect(labels[0]!.kind).toBe('text');
  });

  it('produces one segment + one label per equal-spacing segment', () => {
    const segs: EqualSpacingSegment[] = [
      { x1: 40, y1: 25, x2: 100, y2: 25, distance: 60, targetId: 'a', equal: true },
      { x1: 150, y1: 25, x2: 210, y2: 25, distance: 60, targetId: 'b', equal: true },
    ];
    const { measureLines, labels } = collectEqualSpacingChrome(segs);
    expect(measureLines).toHaveLength(2);
    expect(labels).toHaveLength(2);
    expect(measureLines.every((l) => l.equalMark)).toBe(true);
  });
});

describe('collectAltMeasureChrome', () => {
  it('returns empty arrays for no lines', () => {
    expect(collectAltMeasureChrome([])).toEqual({ measureLines: [], labels: [] });
  });

  it('maps an alt-measure line to a measure segment (no equal mark) + red number', () => {
    const line: AltMeasureLine = {
      x1: 50,
      y1: 25,
      x2: 80,
      y2: 25,
      distance: 30,
      startTick: true,
      endTick: true,
    };
    const { measureLines, labels } = collectAltMeasureChrome([line]);
    expect(measureLines).toEqual([
      { x1: 50, y1: 25, x2: 80, y2: 25, startTick: true, endTick: true },
    ]);
    expect(labels).toHaveLength(1);
    expect(labels[0]!.text).toBe('30');
    expect(labels[0]!.color).toBe(MEASURE_RED);
    expect(labels[0]!.anchorX).toBe(65); // midpoint
    expect(labels[0]!.anchorY).toBe(25);
  });

  it('produces one segment + one label per line (H + V)', () => {
    const lines: AltMeasureLine[] = [
      { x1: 50, y1: 25, x2: 80, y2: 25, distance: 30, startTick: true, endTick: true },
      { x1: 25, y1: 50, x2: 25, y2: 100, distance: 50, startTick: true, endTick: true },
    ];
    const { measureLines, labels } = collectAltMeasureChrome(lines);
    expect(measureLines).toHaveLength(2);
    expect(labels).toHaveLength(2);
    // Alt-measure lines do NOT carry the equal mark.
    expect(measureLines.every((l) => l.equalMark === undefined)).toBe(true);
  });
});
