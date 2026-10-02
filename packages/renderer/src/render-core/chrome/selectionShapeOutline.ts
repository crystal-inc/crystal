import { getRotatedCornersWorld } from '@repo/engine/geometry';
import type { FlatChromeHover, FlatChromeSelection } from './encodeChrome';

/** Add the shape's thin outline only when the selection box does not trace it. */
export function selectionShapeOutline(
  selection: FlatChromeSelection,
  shape: FlatChromeHover | null,
): FlatChromeSelection | null {
  if (!shape) return null;
  const { contour } = shape;
  if (
    contour.length === 4 &&
    contour.every(
      (vertex, index) =>
        !vertex.hasIn &&
        !vertex.hasOut &&
        vertex.startsSubPath === (index === 0),
    )
  ) {
    const box = selection.bbox;
    const corners = getRotatedCornersWorld(
      box.x,
      box.y,
      box.w,
      box.h,
      (box.rotation * 180) / Math.PI,
      (box.skew * 180) / Math.PI,
    );
    // Mirroring can reverse the winding or change the first corner. Match the
    // complete ring rather than just its bounds (a four-point path may cross).
    const sameRing = corners.some((_, start) =>
      [1, -1].some((direction) =>
        contour.every((vertex, index) => {
          const corner = corners[(start + direction * index + 4) % 4]!;
          return (
            Math.abs(vertex.ax - corner.x) <= 1e-6 &&
            Math.abs(vertex.ay - corner.y) <= 1e-6
          );
        }),
      ),
    );
    if (sameRing) return null;
  }
  return {
    bbox: selection.bbox,
    contour,
    usesComponentAccent: shape.usesComponentAccent,
    isPrimary: false,
    showHandles: false,
    isDropTarget: false,
    handleMask: 0,
  };
}
