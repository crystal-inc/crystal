/**
 * The appearance of one layer, field group by field group. A layer and an
 * instance's change of that layer are converted by the same functions, so the
 * two can be compared value by value.
 */
import { perCornerValue, uniformValue } from '@repo/shared';
import type { Fill, Stroke } from '@repo/paint';
import type {
  AppearanceComponent,
  CornerRadius,
  NodeType,
} from '@repo/engine/nodes';
import { convertBlendMode } from './convertBlendMode';
import { resolvePaintImage, type ImageSources } from './convertImage';
import {
  convertFills,
  convertStrokes,
  resolveFigmaStrokeWeight,
} from './convertPaint';
import type { PushWarning } from './importWarnings';
import type { FigmaNodeChange as NodeChange } from './parseFigFile';

/** Every layer imports UNLOCKED: Figma files lock decorative layers (e.g.
 * gradient washes), which then can't be selected on canvas or via the layers
 * panel. We'd rather surface everything as editable than faithfully carry a lock
 * the user can't easily clear. */
export function convertAppearance(
  nc: NodeChange,
  push?: PushWarning,
): AppearanceComponent {
  return {
    opacity: nc.opacity ?? 1,
    visible: nc.visible !== false,
    locked: false,
    blendMode: convertBlendMode(nc.blendMode, push),
  };
}

/** Frames and sections paint their background; every other layer its fills. */
export function layerPaints(
  nc: NodeChange,
  nodeType: NodeType,
): NodeChange['fillPaints'] {
  return (nodeType === 'frame' || nodeType === 'section') &&
    nc.backgroundPaints?.length
    ? nc.backgroundPaints
    : nc.fillPaints;
}

export function convertLayerFills(
  paints: NodeChange['fillPaints'],
  images: ImageSources,
  push?: PushWarning,
): Fill[] {
  return convertFills(paints, push, (paint) =>
    resolvePaintImage(paint, images, push),
  );
}

export function convertLayerStrokes(
  nc: NodeChange,
  push?: PushWarning,
): Stroke[] {
  return convertStrokes(
    nc.strokePaints,
    resolveFigmaStrokeWeight(nc),
    nc.strokeAlign,
    push,
    nc.dashPattern,
    nc.strokeCap,
  );
}

/** An open line has no inside to keep its stroke in. */
export function alongLine(strokes: readonly Stroke[]): Stroke[] {
  return strokes.map((stroke) => ({ ...stroke, position: 'center' }));
}

export function convertCornerRadius(nc: NodeChange): CornerRadius {
  if (nc.rectangleCornerRadiiIndependent) {
    return perCornerValue({
      topLeft: nc.rectangleTopLeftCornerRadius ?? 0,
      topRight: nc.rectangleTopRightCornerRadius ?? 0,
      bottomRight: nc.rectangleBottomRightCornerRadius ?? 0,
      bottomLeft: nc.rectangleBottomLeftCornerRadius ?? 0,
    });
  }
  return uniformValue(nc.cornerRadius ?? 0);
}
