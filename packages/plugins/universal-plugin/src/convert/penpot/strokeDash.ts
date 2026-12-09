/**
 * Penpot expresses a dashed stroke as a `strokeStyle` ENUM, not an interval
 * array. There is no faithful map from an arbitrary neutral `dashPattern` to
 * that enum, so this is a DEGRADE: we snap to the NEAREST preset and REPORT
 * whether the snap was exact — the caller emits a degrade warning when it isn't,
 * so the loss is never silent.
 */

/** The Penpot stroke-style presets a neutral dash can degrade to. */
export type PenpotStrokeStyle = 'solid' | 'dashed' | 'dotted';

export interface PenpotDashResult {
  style: PenpotStrokeStyle;
  /** `true` when the pattern IS the canonical preset for its width (no loss). */
  exact: boolean;
}

const approxEqual = (a: number, b: number, tol: number): boolean =>
  Math.abs(a - b) <= tol;

/**
 * Snap a neutral `dashPattern` (interval array) to the nearest Penpot preset.
 *
 * Canonical presets (see the neutral `Stroke.dashPattern` doc):
 *   - solid  ← empty / absent pattern
 *   - dotted ← a near-zero "on" dash (`[0, ~2·width]`)
 *   - dashed ← everything else with dashes (`[~2·width, ~width]` is the exemplar)
 *
 * `exact` is `true` only when the array equals the canonical preset for `width`
 * within a small tolerance; any other dashed pattern degrades to `dashed` with
 * `exact: false` so the caller can warn.
 */
export function neutralDashToPenpotStyle(
  dashPattern: readonly number[] | undefined,
  width: number,
): PenpotDashResult {
  if (dashPattern === undefined || dashPattern.length === 0) {
    return { style: 'solid', exact: true };
  }
  const tol = Math.max(0.5, width * 0.25);
  const on = dashPattern[0]!;

  // Dotted: a (near) zero-length "on" dash with a gap — Penpot renders round dots.
  if (approxEqual(on, 0, tol)) {
    const exact =
      dashPattern.length === 2 && approxEqual(dashPattern[1]!, width * 2, tol);
    return { style: 'dotted', exact };
  }

  // Dashed: the canonical exemplar is [width*2, width].
  const exact =
    dashPattern.length === 2 &&
    approxEqual(dashPattern[0]!, width * 2, tol) &&
    approxEqual(dashPattern[1]!, width, tol);
  return { style: 'dashed', exact };
}
