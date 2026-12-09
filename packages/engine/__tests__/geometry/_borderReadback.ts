/**
 * Support code shared by the rounded-rect border suites: reading a contour's
 * per-corner reaches back off its own vertices, and comparing two lengths.
 *
 * It sits beside the suites rather than inside `invariants/` because both a
 * plain unit test and a property test measure a contour the same way, and the
 * measurement is not an invariant-only concern.
 */
import type { CornerValues } from '@repo/shared';
import type { PathVertex, SubPath } from '../../src/nodes/types';

/**
 * The per-corner `(rx, ry)` reaches of a contour whose working rect is
 * `[L..R]×[T..B]`. A corner that collapsed to a single sharp vertex reads as
 * `(0, 0)`; a rounded one emits its two edge-tangent vertices, so the reaches
 * fall out of their offsets from the corner.
 *
 * Reading them off the vertices is DELIBERATELY not the same act as rebuilding
 * the contour and comparing: a contour checked against another call of the same
 * builder agrees with itself however that builder divides its edges. These say
 * where the corner actually landed.
 */
export function cornerReaches(
  sub: SubPath,
  L: number,
  T: number,
  R: number,
  B: number,
): CornerValues<{ rx: number; ry: number }> {
  const v = sub.vertices;
  let i = 0;
  const read = (
    from: (first: PathVertex, second: PathVertex) => { rx: number; ry: number },
  ): { rx: number; ry: number } => {
    const first = v[i]!;
    if (first.vertexType === 'straight') {
      i += 1;
      return { rx: 0, ry: 0 };
    }
    const second = v[i + 1]!;
    i += 2;
    return from(first, second);
  };

  // Clockwise from the top-left, matching the contour's own emission order.
  const topLeft = read((first, second) => ({
    rx: second.x - L,
    ry: first.y - T,
  }));
  const topRight = read((first, second) => ({
    rx: R - first.x,
    ry: second.y - T,
  }));
  const bottomRight = read((first, second) => ({
    rx: R - second.x,
    ry: B - first.y,
  }));
  const bottomLeft = read((first, second) => ({
    rx: first.x - L,
    ry: B - second.y,
  }));
  return { topLeft, topRight, bottomRight, bottomLeft };
}

/**
 * Two lengths that are the same length, allowing for the last few ulps.
 *
 * The tolerance is RELATIVE because a reach is recovered by subtracting two
 * coordinates: a radius of `1e-9` on a box 4000 across simply cannot come back
 * bit-exact, and that arithmetic is the probe's, not the contour's. It stays
 * tight enough that any real disagreement — a corner cut to half its edge, or
 * grown by a stroke it should not have been — is orders of magnitude outside.
 */
export function sameLength(actual: number, expected: number): boolean {
  return (
    Math.abs(actual - expected) <=
    1e-9 * Math.max(1, Math.abs(actual), Math.abs(expected))
  );
}
