/**
 * Pure builder — turns a sequence of LayoutRuns + a per-font codepoint→path
 * cache + a resolved stroke spec into a single `PIXI.Graphics` that strokes
 * every glyph in those runs as one composite vector path. Called once per
 * stroke LAYER per text node (up to 3 per spec).
 *
 * Why a single composite path per stroke layer:
 *   - PixiJS Graphics tessellates the composite once and renders the result
 *     as one drawcall per stroke layer.
 *   - Multiple strokes per text node = N drawcalls, scaling linearly.
 *
 * Coordinate convention:
 *   - HarfBuzz emits paths in font design units (upem), y-UP.
 *   - Each glyph translates to its run position `(baseX + glyphX, baseY)`
 *     then scales by `(fontScale, -fontScale)` where `fontScale = fontSize/upem`.
 *   - The negative Y scale flips HB's y-UP into PIXI's y-DOWN.
 *
 * Position → alignment mapping (verified in spec):
 *   - position `outside` → alignment 0
 *   - position `center`  → alignment 0.5
 *   - position `inside`  → alignment 1
 */
import { Graphics, GraphicsPath, Matrix } from 'pixi.js';
import type { LayoutRun } from '../types';

export interface ResolvedTextStroke {
  /** 24-bit RGB tint (0xRRGGBB). */
  tint: number;
  /** 0-1 alpha. */
  alpha: number;
  /** Stroke width in node-local pixels. */
  width: number;
  /** Stroke position semantics — matches engine Stroke.position. */
  position: 'inside' | 'center' | 'outside';
  /** Defaults to 'miter'. */
  join?: 'miter' | 'round' | 'bevel';
  /** Defaults to 'butt'. */
  cap?: 'butt' | 'round' | 'square';
  /** Defaults to 10. */
  miterLimit?: number;
}

export interface RunPlacement {
  run: LayoutRun;
  /** Run's pen position x in node-local pixels. */
  baseX: number;
  /** Run's baseline y in node-local pixels. HB y=0 lands here. */
  baseY: number;
}

export interface BuildStrokeGraphicsInput {
  runs: readonly RunPlacement[];
  /** Per-font lookup: codepoint → SVG path string (HB design units, y-UP). */
  codepointToPath: ReadonlyMap<number, string>;
  /** Resolved stroke style — single layer; caller iterates for stacked strokes. */
  stroke: ResolvedTextStroke;
  /** Font's units-per-em (typically 1000 or 2048). */
  upem: number;
}

function strokePositionToAlignment(pos: 'inside' | 'center' | 'outside'): number {
  // PIXI v8: alignment 0 = outside, 0.5 = center, 1 = inside.
  return pos === 'inside' ? 1 : pos === 'outside' ? 0 : 0.5;
}

export function buildStrokeGraphics(input: BuildStrokeGraphicsInput): Graphics {
  const composite = new GraphicsPath();
  for (const { run, baseX, baseY } of input.runs) {
    const fontScale = run.fontSize / input.upem;
    const text = run.text;
    for (let i = 0; i < text.length; i++) {
      const cp = text.codePointAt(i);
      if (cp === undefined) continue;
      const svgPath = input.codepointToPath.get(cp);
      if (!svgPath) {
        // Advance past surrogate pair trailing unit when we consumed a non-BMP cp.
        if (cp > 0xFFFF) i++;
        continue;
      }
      // glyphAdvances[i] = cumulative advance AFTER glyph i.
      // Glyph i's start x = glyphAdvances[i-1] (or 0 for i=0).
      const glyphX = i === 0 ? 0 : run.glyphAdvances[i - 1] ?? 0;
      const transform = new Matrix()
        .translate(baseX + glyphX, baseY)
        .scale(fontScale, -fontScale);
      composite.addPath(new GraphicsPath(svgPath), transform);
      if (cp > 0xFFFF) i++;
    }
  }

  return new Graphics()
    .path(composite)
    .stroke({
      width: input.stroke.width,
      color: input.stroke.tint,
      alpha: input.stroke.alpha,
      alignment: strokePositionToAlignment(input.stroke.position),
      join: input.stroke.join ?? 'miter',
      cap: input.stroke.cap ?? 'butt',
      miterLimit: input.stroke.miterLimit ?? 10,
    });
}
