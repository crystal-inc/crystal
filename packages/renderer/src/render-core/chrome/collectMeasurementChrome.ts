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
import { EQUAL_SPACING_COLOR, MEASURE_COLOR } from '../../config';

type Dimension = Pick<
  EqualSpacingSegment,
  'x1' | 'y1' | 'x2' | 'y2' | 'distance'
>;

export function measurementChrome(
  dimensions: readonly Dimension[],
  equalMark = false,
) {
  const measureLines: FlatMeasureLine[] = [];
  const measureLabels: FlatChromeLabel[] = [];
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
    const vertical = x1 === x2;
    measureLabels.push({
      text: String(Math.round(distance * 100) / 100),
      anchorX: (x1 + x2) / 2,
      anchorY: (y1 + y2) / 2,
      tangentX: 1,
      tangentY: 0,
      normalX: vertical ? 1 : 0,
      normalY: vertical ? 0 : -1,
      gapPx: equalMark ? 7 : 4,
      fontSize: 11,
      color: equalMark ? EQUAL_SPACING_COLOR : MEASURE_COLOR,
      align: 'center',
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
    );
  }
  return measurementChrome(computeAltMeasure(selected, target));
}
