import type { SubPath } from '../nodes/types';
import type { CornerValues } from '@repo/shared';
import { fmt } from './format';

/**
 * Convert `SubPath[]` (the engine's bezier path representation, produced by
 * `nodeToSubPaths` from `@repo/engine/paths`) to an SVG path `d` string.
 *
 * Each subpath opens with `M`; a segment between two vertices is a straight
 * `L` when neither end carries a handle, else a cubic `C` (control points =
 * anchor + relative handle). A closed subpath appends the wrap-around segment
 * and `Z`. This is the ONE bezier→`d` writer — callers feed it `nodeToSubPaths`
 * output so rect/ellipse/line/path all serialize through the same path builder.
 */
export function subPathsToPathD(subPaths: readonly SubPath[], precision = 3): string {
  const f = (n: number) => fmt(n, precision);
  const out: string[] = [];

  for (const sp of subPaths) {
    const vs = sp.vertices;
    const first = vs[0];
    if (!first) continue;

    out.push(`M ${f(first.x)} ${f(first.y)}`);
    const segCount = sp.closed ? vs.length : vs.length - 1;

    for (let i = 0; i < segCount; i++) {
      const cur = vs[i];
      const next = vs[(i + 1) % vs.length];
      if (!cur || !next) continue;

      const isClosing = sp.closed && i === vs.length - 1;
      const ho = cur.handleOut;
      const hi = next.handleIn;
      if (!ho && !hi) {
        // A straight closing segment is implied by the trailing `Z`, so only
        // emit an explicit `L` for the non-closing straight segments.
        if (!isClosing) out.push(`L ${f(next.x)} ${f(next.y)}`);
      } else {
        const c1x = cur.x + (ho?.x ?? 0);
        const c1y = cur.y + (ho?.y ?? 0);
        const c2x = next.x + (hi?.x ?? 0);
        const c2y = next.y + (hi?.y ?? 0);
        out.push(`C ${f(c1x)} ${f(c1y)} ${f(c2x)} ${f(c2y)} ${f(next.x)} ${f(next.y)}`);
      }
    }

    if (sp.closed) out.push('Z');
  }

  return out.join(' ');
}

/**
 * Build a rounded-rect path `d` with independent named corner radii. Used when
 * a rect's corner radius isn't uniform (SVG `<rect rx>` can only
 * express a single radius). Each radius is clamped to half the smaller
 * dimension; a zero radius degenerates to a sharp corner (the arc is dropped).
 */
export function roundedRectPathD(
  width: number,
  height: number,
  radii: CornerValues<number>,
  precision = 3,
): string {
  const f = (n: number) => fmt(n, precision);
  const max = Math.min(width, height) / 2;
  const clamp = (r: number) => Math.min(Math.max(r, 0), max);
  const tl = clamp(radii.topLeft);
  const tr = clamp(radii.topRight);
  const br = clamp(radii.bottomRight);
  const bl = clamp(radii.bottomLeft);

  return [
    `M ${f(tl)} 0`,
    `H ${f(width - tr)}`,
    tr > 0 ? `A ${f(tr)} ${f(tr)} 0 0 1 ${f(width)} ${f(tr)}` : '',
    `V ${f(height - br)}`,
    br > 0 ? `A ${f(br)} ${f(br)} 0 0 1 ${f(width - br)} ${f(height)}` : '',
    `H ${f(bl)}`,
    bl > 0 ? `A ${f(bl)} ${f(bl)} 0 0 1 0 ${f(height - bl)}` : '',
    `V ${f(tl)}`,
    tl > 0 ? `A ${f(tl)} ${f(tl)} 0 0 1 ${f(tl)} 0` : '',
    'Z',
  ]
    .filter(Boolean)
    .join(' ');
}
