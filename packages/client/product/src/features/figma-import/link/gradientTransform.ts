import type { FigmaMatrix } from '../parseFigFile';
import { invert2x3 } from '../gradientGeometry';
import type { ApiVector } from './figmaApiTypes';

/**
 * The matrix a `.fig` file holds for a gradient (the layer's box to the gradient's own unit
 * square), from the three handles the API gives. A linear gradient runs from (0, .5) to (1, .5)
 * of that square; the others have their centre in its middle. `undefined` for handles on one line.
 */
export function gradientTransform(
  type: string,
  handles: readonly ApiVector[] | undefined,
): FigmaMatrix | undefined {
  const [start, end, width] = handles ?? [];
  if (!start || !end || !width) return undefined;
  const linear = type === 'GRADIENT_LINEAR';
  const alongScale = linear ? 1 : 2;
  const along = {
    x: (end.x - start.x) * alongScale,
    y: (end.y - start.y) * alongScale,
  };
  const across = { x: (width.x - start.x) * 2, y: (width.y - start.y) * 2 };
  const before = linear ? 0 : 0.5;
  return (
    invert2x3({
      m00: along.x,
      m01: across.x,
      m02: start.x - along.x * before - across.x * 0.5,
      m10: along.y,
      m11: across.y,
      m12: start.y - along.y * before - across.y * 0.5,
    }) ?? undefined
  );
}
