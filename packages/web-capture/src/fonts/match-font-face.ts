/** An inclusive `[min, max]` font-weight range; a single weight is `[w, w]`. */
export type FontWeightRange = readonly [number, number];

/**
 * The faces of one family in the order a browser prefers them for `desiredWeight` — the CSS
 * Fonts 4 font-weight matching algorithm (https://www.w3.org/TR/css-fonts-4/#font-style-matching).
 * The first entry is the face the browser draws; the rest are what it would fall back to were
 * that face absent, which is the order a capture tries them in when a face cannot be used.
 *
 * A face whose range contains the desired weight matches outright. Otherwise each face is
 * measured by its range's nearest end, and:
 * - desired 400–500: heavier faces up to 500 ascending, then lighter descending, then heavier
 *   than 500 ascending;
 * - desired below 400: lighter descending, then heavier ascending;
 * - desired above 500: heavier ascending, then lighter descending.
 *
 * Faces that tie — the same nearest weight — resolve to the LAST declared, as later `@font-face`
 * rules win in the cascade. Style and stretch are the caller's to have narrowed `faces` by.
 */
export function rankFontFacesByWeight<T>(
  faces: readonly T[],
  desiredWeight: number,
  rangeOf: (face: T) => FontWeightRange,
): T[] {
  return faces
    .map((face, index) => {
      const [min, max] = rangeOf(face);
      const nearest =
        desiredWeight < min ? min : desiredWeight > max ? max : desiredWeight;
      return { face, index, nearest, ...searchStep(desiredWeight, nearest) };
    })
    .sort(
      (a, b) =>
        a.step - b.step ||
        (a.nearest - b.nearest) * a.direction ||
        b.index - a.index,
    )
    .map(({ face }) => face);
}

/** The face the browser draws for `desiredWeight`, or undefined when there is none. */
export function matchFontFace<T>(
  faces: readonly T[],
  desiredWeight: number,
  rangeOf: (face: T) => FontWeightRange,
): T | undefined {
  return rankFontFacesByWeight(faces, desiredWeight, rangeOf)[0];
}

/**
 * Which step of the CSS search reaches a face whose nearest weight is `nearest`, and the
 * direction (1 ascending, −1 descending) that step walks in.
 */
function searchStep(
  desired: number,
  nearest: number,
): { step: number; direction: 1 | -1 } {
  if (nearest === desired) return { step: 0, direction: 1 };
  if (desired >= 400 && desired <= 500) {
    if (nearest > desired && nearest <= 500) return { step: 1, direction: 1 };
    if (nearest < desired) return { step: 2, direction: -1 };
    return { step: 3, direction: 1 };
  }
  if (desired < 400)
    return nearest < desired
      ? { step: 1, direction: -1 }
      : { step: 2, direction: 1 };
  return nearest > desired
    ? { step: 1, direction: 1 }
    : { step: 2, direction: -1 };
}

/**
 * The weights a `@font-face` `font-weight` descriptor declares (`normal`, `bold`, one value or a
 * range), or `'auto'` when it declares none — CSS Fonts 4 then takes the range from the font.
 */
export function declaredFontWeights(
  descriptor: string,
): FontWeightRange | 'auto' {
  const tokens = descriptor.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length || (tokens.length === 1 && tokens[0] === 'auto'))
    return 'auto';
  const values = tokens
    .map((token) =>
      token === 'normal' ? 400 : token === 'bold' ? 700 : Number(token),
    )
    .filter(Number.isFinite);
  const min = values[0] ?? 400;
  const max = values[1] ?? min;
  return [Math.min(min, max), Math.max(min, max)];
}
