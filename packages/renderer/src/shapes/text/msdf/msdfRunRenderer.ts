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
): PIXI.BitmapText | null {
  const italic = run.fontStyle === 'italic';
  const bitmapFontFamily = getMsdfFontFamily(run.fontFamily, run.fontWeight, italic);
  if (!bitmapFontFamily) return null;

  const { tint, alpha } = parseColorToTint(run.color);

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
