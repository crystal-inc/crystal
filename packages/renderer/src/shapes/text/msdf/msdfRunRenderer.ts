import * as PIXI from 'pixi.js';
import { parseColorToTint } from '../render/textShapeHelpers';
import type { LayoutRun } from '../types';
import { getMsdfFontFamily } from './msdfFontRegistry';

export interface RunPlacement {
  /** Inline-axis position of the run's leading edge (logical text coordinates). */
  x: number;
  /**
   * Block-axis position of the LINE TOP (not baseline) in logical text
   * coordinates. PixiJS BitmapText interprets `bt.y` as the origin from which
   * its internal cursor starts at `baseLineOffset` (in BMFont units, scaled
   * by `style.fontSize / font.baseMeasurementFontSize`). Each glyph then
   * draws at `bt.y + (baseLineOffset + yOffset) * scale`, which naturally
   * places the line's baseline a bit below `bt.y` according to the font's
   * own metrics. Passing the layout-computed baseline here would double-count
   * the offset and push every glyph down by ~`baseLineOffset * scale` (one
   * em-ish at typical sizes) — i.e. text would appear below the frame.
   */
  y: number;
}

/**
 * Optional overrides for `buildBitmapTextForRun`.
 *
 * `tintOverride` — when supplied, the BitmapText's `tint` + `alpha` are taken
 * from the override instead of being parsed from `run.color`. Used by
 * TextShape to apply node-level `fills` (Figma semantics: node fills win over
 * per-run text-mark color) and to paint the ghost-outline copies that
 * simulate a stroke.
 *
 * `fontOverride` — when supplied, the BitmapText's `fontFamily` is resolved
 * from this tuple instead of `(run.fontFamily, run.fontWeight, run.fontStyle)`.
 * Used by TextShape's FOUT-mitigation path: when the run's target font isn't
 * yet baked into MSDF, render with the previously-used font so text stays
 * visible during the swap (~100-500 ms worker bake window). All other
 * run properties (fontSize, letterSpacing, color, text) are kept — only the
 * typeface changes.
 */
export interface BuildBitmapTextOptions {
  tintOverride?: { tint: number; alpha: number } | null;
  fontOverride?: { family: string; weight: number; italic: boolean } | null;
}

/**
 * Build a PixiJS BitmapText for a single LayoutRun. Returns null if no MSDF
 * font is registered for (run.fontFamily, run.fontWeight, italic) — the caller
 * (TextShape.buildSprites) skips the run in that case.
 *
 * BitmapText handles all SDF shader plumbing internally — uniform binding,
 * batching, world transform — through PixiJS's native AbstractBitmapTextPipe
 * (which routes through SdfShader when the font's distanceField.type !== 'none').
 */
export function buildBitmapTextForRun(
  run: LayoutRun,
  placement: RunPlacement,
  opts: BuildBitmapTextOptions = {},
): PIXI.BitmapText | null {
  const resolvedFamily = opts.fontOverride?.family ?? run.fontFamily;
  const resolvedWeight = opts.fontOverride?.weight ?? run.fontWeight;
  const resolvedItalic =
    opts.fontOverride?.italic ?? (run.fontStyle === 'italic');
  const bitmapFontFamily = getMsdfFontFamily(resolvedFamily, resolvedWeight, resolvedItalic);
  if (!bitmapFontFamily) return null;

  // Node-level fill (when present) fully replaces the per-run mark color —
  // alpha included. This matches the Figma model where node fills override
  // any text-mark color the run carries. With no override, fall back to the
  // mark's CSS color parse.
  const { tint, alpha } = opts.tintOverride
    ? opts.tintOverride
    : parseColorToTint(run.color);

  const bt = new PIXI.BitmapText({
    text: run.text,
    style: {
      fontFamily: bitmapFontFamily,
      fontSize: run.fontSize,
      letterSpacing: run.letterSpacing,
    },
  });
  bt.x = placement.x;
  bt.y = placement.y;
  bt.tint = tint;
  bt.alpha = alpha;
  return bt;
}
