import {
  affineBoxTransform,
  mapAffineBoxBounds,
  type Bounds,
} from '@repo/engine/geometry';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import {
  computeAltMeasure,
  computeMeasurements,
  type EqualSpacingSegment,
} from '@repo/engine/snapping';
import type {
  FlatChromeLabel,
  FlatChromeSelection,
  FlatMeasureLine,
} from './encodeChrome';
import {
  CONTAINER_LABEL_LINE_BOX_EM,
  EQUAL_SPACING_LABEL_GAP_PX,
  MEASURE_COLOR,
  MEASURE_LABEL_GAP_PX,
  MEASURE_LABEL_INK,
  MEASURE_LABEL_PILL_PAD_X_PX,
  MEASURE_LABEL_PILL_PAD_Y_PX,
  MEASURE_LABEL_PILL_RADIUS_PX,
  SNAP_GUIDE_COLOR,
} from '../../config';

type Dimension = Pick<
  EqualSpacingSegment,
  'x1' | 'y1' | 'x2' | 'y2' | 'distance'
>;

const MEASURE_FONT_PX = 11;

/**
 * The dimension lines and their numbers, in world space.
 *
 * An equal gap is part of the snap that found it, so its line and number take
 * the snap guide's colour; an Option-hover measure keeps its own. Each number
 * sits on a plate of its line's colour with white digits, so neither its line
 * nor the content under it runs through them.
 *
 * A label reads horizontally and is pushed off its line across the reading
 * direction only, so a horizontal gap's plate sits above its line. A vertical
 * gap's plate has to sit beside its line instead: it starts `gap` CSS px to the
 * right of it, centred on the line's midpoint by its height. Those two offsets
 * run along the text, which the wire cannot express in screen pixels, so they
 * are converted at `viewportScale`; chrome is rebuilt on every scale change,
 * as container labels are.
 */
export function measurementChrome(
  dimensions: readonly Dimension[],
  viewportScale: number,
  equalMark = false,
) {
  const measureLines: FlatMeasureLine[] = [];
  const measureLabels: FlatChromeLabel[] = [];
  const gapPx = equalMark ? EQUAL_SPACING_LABEL_GAP_PX : MEASURE_LABEL_GAP_PX;
  const accent = equalMark ? SNAP_GUIDE_COLOR : MEASURE_COLOR;
  const pill = {
    background: accent,
    border: accent,
    padXPx: MEASURE_LABEL_PILL_PAD_X_PX,
    padYPx: MEASURE_LABEL_PILL_PAD_Y_PX,
    radiusPx: MEASURE_LABEL_PILL_RADIUS_PX,
  };
  const halfPlatePx =
    (MEASURE_FONT_PX * CONTAINER_LABEL_LINE_BOX_EM) / 2 +
    MEASURE_LABEL_PILL_PAD_Y_PX;
  for (const { x1, x2, y1, y2, distance } of dimensions) {
    measureLines.push({
      x1,
      x2,
      y1,
      y2,
      startTick: true,
      endTick: true,
      equalMark,
    });
    const vertical = x1 === x2 && y1 !== y2;
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    measureLabels.push({
      text: String(Math.round(distance * 100) / 100),
      ...(vertical
        ? {
            anchorX: midX + gapPx / viewportScale,
            anchorY: midY - halfPlatePx / viewportScale,
            normalX: 0,
            normalY: 1,
            gapPx: 0,
            align: 'start' as const,
          }
        : {
            anchorX: midX,
            anchorY: midY,
            normalX: 0,
            normalY: -1,
            gapPx,
            align: 'center' as const,
          }),
      tangentX: 1,
      tangentY: 0,
      fontSize: MEASURE_FONT_PX,
      color: MEASURE_LABEL_INK,
      pill,
      // A gap's number is drawn whenever its line is: there are only a few,
      // each sized in screen pixels, so none hides with container names at low
      // zoom.
      fitBasedVisibility: true,
    });
  }
  return { measureLines, measureLabels };
}

function contains(outer: Bounds, inner: Bounds): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height
  );
}

export function collectHoverMeasurements(
  selection: readonly FlatChromeSelection[],
  hovered: ResolvedSceneTarget,
  viewportScale: number,
) {
  // Reuse the prepared shared box. An Option hover must not traverse all
  // selected layers again, even for an aggregate or a projected instance.
  const box = selection.find((item) => item.isPrimary)?.bbox;
  if (!box) return;
  const { x, y, w, h, rotation, skew } = box;
  const matrix = affineBoxTransform({
    x,
    y,
    width: w,
    height: h,
    rotation: (rotation * 180) / Math.PI,
    skew: (skew * 180) / Math.PI,
  });
  const selected = mapAffineBoxBounds(matrix, w, h);
  const { width, height } = hovered.node.components.transform;
  const target = mapAffineBoxBounds(hovered.worldAffine, width, height);
  if (!selected || !target) return;
  if (contains(target, selected) || contains(selected, target)) {
    const [inner, outer] = contains(target, selected)
      ? [selected, target]
      : [target, selected];
    return measurementChrome(
      computeMeasurements(
        inner,
        [{ kind: 'frame', id: hovered.node.id, bounds: outer }],
        0,
      ),
      viewportScale,
    );
  }
  return measurementChrome(computeAltMeasure(selected, target), viewportScale);
}
