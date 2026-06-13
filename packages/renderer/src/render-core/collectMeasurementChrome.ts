/**
 * Map the engine's pure `Measurement[]` (live-drag dimension gaps) into the
 * WORLD-space chrome the engine-drawn chrome pass consumes: a `FlatMeasureLine`
 * per gap (the red segment + end-ticks) plus a red distance-number `FlatChromeLabel`
 * anchored at each segment's midpoint. There is NO live PixiJS measurement
 * renderer to mirror — Figma-style live measurement is net-new in the chrome pass,
 * so this collector is the single producer.
 *
 * COMPUTE stays in the engine (`computeMeasurements`, fully unit-tested, pure);
 * this collector is the thin transport-shaping step. The distance numbers ride the
 * EXISTING label path (red color), so no new label type is introduced.
 */
import type { Measurement } from '@repo/engine/snapping';
import type { FlatChromeLabel, FlatMeasureLine } from './encodeChrome';

/**
 * Figma's live-measurement red, 0xRRGGBBAA straight (matches the render-core
 * `SNAP_RED` / measure-red `#FF0000`). The distance number is drawn in this color.
 */
export const MEASURE_RED = 0xff0000ff;

/** Distance-number font size in CSS px (× dpr render-side). */
const MEASURE_LABEL_FONT_PX = 11;

export interface CollectedMeasurementChrome {
  /** The red dimension segments (+ end-tick flags). */
  measureLines: FlatMeasureLine[];
  /** The red distance numbers, one per segment, anchored at its midpoint. */
  labels: FlatChromeLabel[];
}

/**
 * Build the measurement chrome (segments + red number labels) from the engine's
 * measurements. Both end-ticks are drawn on every segment (Figma's edge caps). The
 * number text is the rounded pixel gap; it anchors at the segment midpoint via a
 * zero-size label box (the render-core label path lifts text above the box's
 * top-left, so the number sits just above each segment).
 */
export function collectMeasurementChrome(
  measurements: readonly Measurement[],
): CollectedMeasurementChrome {
  const measureLines: FlatMeasureLine[] = [];
  const labels: FlatChromeLabel[] = [];

  for (const m of measurements) {
    measureLines.push({
      x1: m.x1,
      y1: m.y1,
      x2: m.x2,
      y2: m.y2,
      startTick: true,
      endTick: true,
    });

    const midX = (m.x1 + m.x2) / 2;
    const midY = (m.y1 + m.y2) / 2;
    labels.push({
      x: midX,
      y: midY,
      w: 0,
      h: 0,
      rotation: 0,
      fontSize: MEASURE_LABEL_FONT_PX,
      color: MEASURE_RED,
      selected: false,
      hovered: false,
      text: String(Math.round(m.distance)),
    });
  }

  return { measureLines, labels };
}
