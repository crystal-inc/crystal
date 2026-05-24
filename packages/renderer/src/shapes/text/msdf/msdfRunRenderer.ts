import * as PIXI from 'pixi.js';
import { parseColorToTint } from '../render/textShapeHelpers';
import type { LayoutRun } from '../types';
import { getMsdfFontFamily } from './msdfFontRegistry';

export interface RunPlacement {
  /** Inline-axis position of the run's leading edge (logical text coordinates). */
  x: number;
  /** Baseline Y in logical text coordinates. */
  y: number;
}

/**
 * Build a PixiJS BitmapText for a single LayoutRun. Returns null if no MSDF
 * font is registered for (run.fontFamily, run.fontWeight, italic) — the caller
 * (TextShape.buildSprites) falls back to the per-glyph Sprite pipeline in that
 * case.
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
