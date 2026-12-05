import { describe, expect, it } from 'vitest';
import type {
  AltMeasureLine,
  EqualSpacingSegment,
  Measurement,
} from '@repo/engine/snapping';
import {
  collectAltMeasureChrome,
  collectEqualSpacingChrome,
  collectMeasurementChrome,
} from '../../../src/render-core/chrome/collectMeasurementChrome';
import { CONTAINER_LABEL_GAP_PX } from '../../../src/config';

describe('measurement chrome', () => {
  it('emits no segments or labels when there are no measurements', () => {
    const empty = { measureLines: [], labels: [] };
    expect(collectMeasurementChrome([])).toEqual(empty);
    expect(collectEqualSpacingChrome([])).toEqual(empty);
    expect(collectAltMeasureChrome([])).toEqual(empty);
  });

  it('draws one capped line and one upright rounded distance label per drag gap', () => {
    const measurements: Measurement[] = [
      {
        side: 'left',
        x1: 40,
        y1: 25,
        x2: 100,
        y2: 25,
        distance: 60,
        targetId: 'sib',
      },
      {
        side: 'top',
        x1: 90,
        y1: 14,
        x2: 90,
        y2: 50,
        distance: 36,
        targetId: 'above',
      },
      {
        side: 'right',
        x1: 0,
        y1: 0,
        x2: 12.6,
        y2: 0,
        distance: 12.6,
        targetId: 'right',
      },
    ];
    const { measureLines, labels } = collectMeasurementChrome(measurements);

    expect(measureLines).toEqual([
      { x1: 40, y1: 25, x2: 100, y2: 25, startTick: true, endTick: true },
      { x1: 90, y1: 14, x2: 90, y2: 50, startTick: true, endTick: true },
      { x1: 0, y1: 0, x2: 12.6, y2: 0, startTick: true, endTick: true },
    ]);
    expect(labels.map(({ text }) => text)).toEqual(['60', '36', '13']);
    expect(labels[1]).toMatchObject({
      anchorX: 90,
      anchorY: 32,
      tangentX: 1,
      tangentY: 0,
      normalX: 0,
      normalY: -1,
      color: 0xff0000ff,
      align: 'start',
      gapPx: CONTAINER_LABEL_GAP_PX,
    });
  });

  it('pairs each equal-spacing line and its equals mark with a magenta number', () => {
    const segments: EqualSpacingSegment[] = [
      {
        x1: 40,
        y1: 25,
        x2: 100,
        y2: 25,
        distance: 60,
        targetId: 'a',
        equal: true,
      },
      {
        x1: 150,
        y1: 25,
        x2: 210,
        y2: 25,
        distance: 60,
        targetId: 'b',
        equal: true,
      },
    ];
    const { measureLines, labels } = collectEqualSpacingChrome(segments);

    expect(measureLines).toEqual([
      {
        x1: 40,
        y1: 25,
        x2: 100,
        y2: 25,
        startTick: true,
        endTick: true,
        equalMark: true,
      },
      {
        x1: 150,
        y1: 25,
        x2: 210,
        y2: 25,
        startTick: true,
        endTick: true,
        equalMark: true,
      },
    ]);
    expect(labels).toMatchObject([
      {
        text: '60',
        anchorX: 70,
        anchorY: 25,
        color: 0xff00ffff,
        tangentX: 1,
        normalY: -1,
      },
      { text: '60', anchorX: 180, anchorY: 25, color: 0xff00ffff },
    ]);
  });

  it('keeps each Alt-measure line’s own ticks and red distance label', () => {
    const lines: AltMeasureLine[] = [
      {
        x1: 50,
        y1: 25,
        x2: 80,
        y2: 25,
        distance: 30,
        startTick: true,
        endTick: true,
      },
      {
        x1: 25,
        y1: 50,
        x2: 25,
        y2: 100,
        distance: 50,
        startTick: false,
        endTick: true,
      },
    ];
    const { measureLines, labels } = collectAltMeasureChrome(lines);

    expect(measureLines).toEqual([
      { x1: 50, y1: 25, x2: 80, y2: 25, startTick: true, endTick: true },
      { x1: 25, y1: 50, x2: 25, y2: 100, startTick: false, endTick: true },
    ]);
    expect(labels).toMatchObject([
      { text: '30', anchorX: 65, anchorY: 25, color: 0xff0000ff },
      { text: '50', anchorX: 25, anchorY: 75, color: 0xff0000ff },
    ]);
  });
});
