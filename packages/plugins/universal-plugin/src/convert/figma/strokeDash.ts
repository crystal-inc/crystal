/// <reference types="@figma/plugin-typings" />
import type { StrokeCap as NeutralStrokeCap } from '../../stroke';
import { FIGMA_STROKE_CAPS, readFigmaStrokeCap } from '../../vocabulary/figma';

/**
 * Figma carries a dashed stroke as a `dashPattern` interval array PLUS a
 * `strokeCap` — the SAME shape as the neutral `Stroke`, so the pattern maps 1:1
 * (identity) and only the cap enum needs translating.
 *
 * The cap decision itself — including that figma's connector arrow caps read as
 * `butt` — lives in `vocabulary/figma`, shared with Crystal's `.fig` importer.
 */

/** Map a neutral dash cap → Figma's `StrokeCap` (the shared cap enum). */
export function neutralCapToFigma(cap: NeutralStrokeCap): StrokeCap {
  return FIGMA_STROKE_CAPS[cap].figma;
}

/**
 * Inverse: a Figma `StrokeCap` → the neutral cap. Figma's five endpoint
 * decorations have no dash-cap equivalent and read as `butt` — an honest lossy
 * read, not a throw.
 *
 * A spelling NO row accounts for — a cap figma adds after this was written — also
 * reads as `butt`, deliberately, rather than refusing the stroke. Two reasons: an
 * endpoint decoration is not the stroke, so refusing the whole value over one
 * would lose far more than it protects; and Crystal's `.fig` importer falls back
 * the same way, so refusing here would make sync STRICTER THAN IMPORT on the same
 * data, which is the exact disagreement this shared table exists to end.
 */
export function figmaCapToNeutral(cap: StrokeCap): NeutralStrokeCap {
  return readFigmaStrokeCap(cap) ?? 'butt';
}
