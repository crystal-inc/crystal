import { describe, expect, it } from 'vitest';
import { measurementChrome } from '../../../src/render-core/chrome/collectMeasurementChrome';
import {
  CONTAINER_LABEL_LINE_BOX_EM,
  EQUAL_SPACING_LABEL_GAP_PX,
  MEASURE_COLOR,
  MEASURE_LABEL_GAP_PX,
  MEASURE_LABEL_INK,
  MEASURE_LABEL_PILL_PAD_Y_PX,
  SNAP_GUIDE_COLOR,
} from '../../../src/config';

const horizontal = { x1: 0, y1: 50, x2: 40, y2: 50, distance: 40 };
const vertical = { x1: 20, y1: 0, x2: 20, y2: 39, distance: 39 };

/** The `=` mark reaches this far either side of its line (2 px + half a hairline). */
const EQUAL_MARK_REACH_PX = 2.5;

describe('measurementChrome', () => {
  it('draws an equal gap in the snap guide colour, number included', () => {
    const { measureLines, measureLabels } = measurementChrome(
      [horizontal, vertical],
      1,
      true,
    );
    expect(measureLines.every((line) => line.equalMark)).toBe(true);
    for (const label of measureLabels) {
      expect(label.pill?.background).toBe(SNAP_GUIDE_COLOR);
      expect(label.color).toBe(MEASURE_LABEL_INK);
    }
  });

  it('keeps an Option measure in its own colour', () => {
    const { measureLines, measureLabels } = measurementChrome(
      [horizontal, vertical],
      1,
    );
    expect(measureLines.some((line) => line.equalMark)).toBe(false);
    for (const label of measureLabels) {
      expect(label.pill?.background).toBe(MEASURE_COLOR);
      expect(label.color).toBe(MEASURE_LABEL_INK);
    }
    expect(MEASURE_COLOR).not.toBe(SNAP_GUIDE_COLOR);
  });

  it('puts every number on a plate that shows at any zoom', () => {
    const { measureLabels } = measurementChrome([horizontal, vertical], 0.05);
    for (const label of measureLabels) {
      expect(label.pill).toBeDefined();
      expect(label.fitBasedVisibility).toBe(true);
    }
  });

  it.each([0.1, 1, 8])(
    'leaves a clear gap between the = mark and the plate at %sx',
    (scale) => {
      // Measured apart: at a low zoom these two would share their plates' room.
      const [above] = measurementChrome(
        [horizontal],
        scale,
        true,
      ).measureLabels;
      const [beside] = measurementChrome([vertical], scale, true).measureLabels;
      // Above a horizontal line: the plate's near side is `gapPx` off the line.
      expect(above).toMatchObject({ anchorY: horizontal.y1, normalY: -1 });
      expect(above!.gapPx).toBe(EQUAL_SPACING_LABEL_GAP_PX);
      // Beside a vertical line: the plate starts `gap` screen px to its right.
      const offsetPx = (beside!.anchorX - vertical.x1) * scale;
      expect(offsetPx).toBeCloseTo(EQUAL_SPACING_LABEL_GAP_PX);
      expect(beside!.align).toBe('start');
      expect(EQUAL_SPACING_LABEL_GAP_PX - EQUAL_MARK_REACH_PX).toBeGreaterThan(
        4,
      );
    },
  );

  it.each([0.1, 1, 8])(
    'centres a vertical gap’s plate on its line at %sx',
    (scale) => {
      const [label] = measurementChrome([vertical], scale).measureLabels;
      const plateHeightPx =
        label!.fontSize * CONTAINER_LABEL_LINE_BOX_EM +
        2 * MEASURE_LABEL_PILL_PAD_Y_PX;
      // The plate hangs down from its anchor (normal +y, no gap).
      expect(label).toMatchObject({ normalY: 1, gapPx: 0 });
      const centreY = label!.anchorY + plateHeightPx / 2 / scale;
      expect(centreY).toBeCloseTo((vertical.y1 + vertical.y2) / 2);
      expect((label!.anchorX - vertical.x1) * scale).toBeCloseTo(
        MEASURE_LABEL_GAP_PX,
      );
    },
  );

  // A 20-wide box with 8 px gaps either side, as `computeEqualSpacing` pairs it.
  const left = { x1: 92, y1: 50, x2: 100, y2: 50, distance: 8 };
  const right = { x1: 120, y1: 50, x2: 128, y2: 50, distance: 8 };
  const digits = (text: string, fontSize: number) => ({
    width: text.length * fontSize * 0.6,
    height: fontSize,
  });

  it('shows both numbers of an equal pair that has room for them', () => {
    const { measureLines, measureLabels } = measurementChrome(
      [left, right],
      1,
      true,
      digits,
    );
    expect(measureLines).toHaveLength(2);
    expect(measureLabels).toHaveLength(2);
  });

  it.each([0.1, 0.25])(
    'keeps one number where an equal pair’s plates would cover each other at %sx',
    (scale) => {
      const { measureLines, measureLabels } = measurementChrome(
        [left, right],
        scale,
        true,
        digits,
      );
      // Every line and its = mark still draws; only the repeated number goes.
      expect(measureLines).toHaveLength(2);
      expect(measureLabels.map((label) => label.text)).toEqual(['8']);
    },
  );
});
