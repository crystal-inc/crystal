import type { SubPath } from '../../nodes/types';

/**
 * Serialize a node's `SubPath[]` into an SVG path `d` string. The INVERSE of
 * svg-import's `convertPathD`: handles (`handleIn` / `handleOut`, stored as
 * offsets relative to their vertex) become cubic-bezier `C` commands; a closed
 * sub-path ends with `Z`.
 *
 * Each segment between consecutive vertices `a → b` emits a `C` when EITHER
 * `a.handleOut` or `b.handleIn` is present (the absent side collapses to the
 * vertex itself, matching a straight tangent); otherwise a straight `L`. The
 * closing segment of a closed sub-path (`last → first`) is emitted the same way
 * before the trailing `Z`.
 *
 * Coordinates are rounded to 3 decimals to keep golden snapshots stable and the
 * output compact. Numbers that round to an integer drop the decimal tail.
 */
export function subPathsToD(subPaths: readonly SubPath[]): string {
  const parts: string[] = [];

  for (const sub of subPaths) {
    const vs = sub.vertices;
    if (vs.length === 0) continue;

    const first = vs[0]!;
    parts.push(`M ${n(first.x)} ${n(first.y)}`);

    for (let i = 1; i < vs.length; i++) {
      parts.push(segment(vs[i - 1]!, vs[i]!));
    }

    if (sub.closed && vs.length > 1) {
      parts.push(segment(vs[vs.length - 1]!, first));
      parts.push('Z');
    } else if (sub.closed) {
      parts.push('Z');
    }
  }

  return parts.join(' ');
}

function segment(a: SubPath['vertices'][number], b: SubPath['vertices'][number]): string {
  const out = a.handleOut;
  const inn = b.handleIn;
  if (!out && !inn) {
    return `L ${n(b.x)} ${n(b.y)}`;
  }
  const c1x = a.x + (out?.x ?? 0);
  const c1y = a.y + (out?.y ?? 0);
  const c2x = b.x + (inn?.x ?? 0);
  const c2y = b.y + (inn?.y ?? 0);
  return `C ${n(c1x)} ${n(c1y)} ${n(c2x)} ${n(c2y)} ${n(b.x)} ${n(b.y)}`;
}

function n(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}
