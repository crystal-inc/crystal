/**
 * Map the engine's pure `Measurement[]` (live-drag dimension gaps) into the
 * WORLD-space chrome the engine-drawn chrome pass consumes: a `FlatMeasureLine`
 * per gap (the red segment + end-ticks) plus a red distance-number `FlatChromeLabel`
 * anchored at each segment's midpoint. This collector is the single producer.
 *
 * COMPUTE stays in the engine (`computeMeasurements`, fully unit-tested, pure);
 * this collector is the thin transport-shaping step. The distance numbers ride the
 * EXISTING label path (red color), so no new label type is introduced.
 */
import type {
  AltMeasureLine,
  EqualSpacingSegment,
  Measurement,
} from '@repo/engine/snapping';
import { CONTAINER_LABEL_GAP_PX } from '../../config';
import type { FlatChromeLabel, FlatMeasureLine } from './encodeChrome';

/**
 * The live-measurement red, 0xRRGGBBAA straight (matches the render-core
 * `SNAP_RED` / measure-red `#FF0000`). The distance number is drawn in this color.
 */
export const MEASURE_RED = 0xff0000ff;

/**
 * The equal-distribution magenta, 0xRRGGBBAA straight (matches the render-core
 * `MEASURE_MAGENTA`). Equal-spacing markers (segment + `=` + distance number) are
 * drawn in this color to distinguish them from plain red distance measurements.
 */
export const MEASURE_MAGENTA = 0xff00ffff;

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
 * measurements. Both end-ticks are drawn on every segment (edge caps). The
 * number text is the rounded pixel gap, anchored at the segment midpoint and
 * lifted just above it — see `measureNumber` for how that is stated.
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
    labels.push(measureNumber(m.x1, m.y1, m.x2, m.y2, m.distance));
  }

  return { measureLines, labels };
}

/**
 * A distance-number label anchored at a segment's midpoint, reading left to
 * right and lifted straight up off it (shared by all three measurement
 * collectors — drag gaps, equal-spacing, and alt-measure). `color` defaults to
 * the measurement red; equal-spacing passes magenta so its markers read as one
 * set.
 *
 * A measurement number does NOT hang off a box, so it does not go through the
 * placement model: it states its own placement directly, and it is deliberately
 * the SAME placement it has always had. The tangent is world +x and the outward
 * normal world -y (screen up), which is upright regardless of how the elements
 * being measured are turned — a number that leaned with the thing it measures
 * would be harder to read, not easier.
 */
function measureNumber(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  distance: number,
  color: number = MEASURE_RED,
): FlatChromeLabel {
  return {
    anchorX: (x1 + x2) / 2,
    anchorY: (y1 + y2) / 2,
    tangentX: 1,
    tangentY: 0,
    normalX: 0,
    normalY: -1,
    // The shared plain-text label gap — the same clearance a container name
    // keeps off its frame's edge. Unchanged for measurements.
    gapPx: CONTAINER_LABEL_GAP_PX,
    fontSize: MEASURE_LABEL_FONT_PX,
    color,
    align: 'start',
    text: String(Math.round(distance)),
  };
}

/**
 * Map the engine's equal-spacing segments (7c.3, the "distribute evenly"
 * affordance) into chrome: each matched gap becomes a red `FlatMeasureLine` with
 * the `equalMark` flag set (render-core draws the small `=` at the midpoint in
 * magenta) plus a MAGENTA distance number — so the equal markers read as one set,
 * distinct from plain red measurements. Both end-ticks are drawn, same as the
 * drag-gap collector.
 */
export function collectEqualSpacingChrome(
  segments: readonly EqualSpacingSegment[],
): CollectedMeasurementChrome {
  const measureLines: FlatMeasureLine[] = [];
  const labels: FlatChromeLabel[] = [];

  for (const s of segments) {
    measureLines.push({
      x1: s.x1,
      y1: s.y1,
      x2: s.x2,
      y2: s.y2,
      startTick: true,
      endTick: true,
      equalMark: true,
    });
    labels.push(
      measureNumber(s.x1, s.y1, s.x2, s.y2, s.distance, MEASURE_MAGENTA),
    );
  }

  return { measureLines, labels };
}

/**
 * Map the engine's Alt/Option measure-on-hover lines (7c.3) into chrome: each H/V
 * dimension line becomes a red `FlatMeasureLine` (NO equal mark — these are plain
 * distance measures, not an equalize cue) plus a red distance number at the
 * midpoint. The line's own `startTick` / `endTick` flags ride through.
 */
export function collectAltMeasureChrome(
  lines: readonly AltMeasureLine[],
): CollectedMeasurementChrome {
  const measureLines: FlatMeasureLine[] = [];
  const labels: FlatChromeLabel[] = [];

  for (const l of lines) {
    measureLines.push({
      x1: l.x1,
      y1: l.y1,
      x2: l.x2,
      y2: l.y2,
      startTick: l.startTick,
      endTick: l.endTick,
    });
    labels.push(measureNumber(l.x1, l.y1, l.x2, l.y2, l.distance));
  }

  return { measureLines, labels };
}
