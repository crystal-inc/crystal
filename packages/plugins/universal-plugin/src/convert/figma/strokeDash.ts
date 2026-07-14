/// <reference types="@figma/plugin-typings" />
import type { StrokeCap as NeutralStrokeCap } from '../../stroke';

/**
 * Figma carries a dashed stroke as a `dashPattern` interval array PLUS a
 * `strokeCap` — the SAME shape as the neutral `Stroke`, so the pattern maps 1:1
 * (identity) and only the cap enum needs translating.
 */

/** Map a neutral dash cap → Figma's `StrokeCap` (the shared cap enum). */
export function neutralCapToFigma(cap: NeutralStrokeCap): StrokeCap {
  switch (cap) {
    case 'butt':
      return 'NONE';
    case 'round':
      return 'ROUND';
    case 'square':
      return 'SQUARE';
  }
}

/**
 * Inverse: a Figma `StrokeCap` → the neutral cap. Figma's arrow caps
 * (`ARROW_LINES` / `ARROW_EQUILATERAL`) have no dash-cap equivalent, so they
 * fall back to `butt` (the neutral default) — an honest lossy read, not a throw.
 */
export function figmaCapToNeutral(cap: StrokeCap): NeutralStrokeCap {
  switch (cap) {
    case 'ROUND':
      return 'round';
    case 'SQUARE':
      return 'square';
    case 'NONE':
    case 'ARROW_LINES':
    case 'ARROW_EQUILATERAL':
      return 'butt';
    default:
      return 'butt';
  }
}
