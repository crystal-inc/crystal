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
import { Graphics, GraphicsPath } from 'pixi.js';
import { graphemeBoundaries } from '../graphemeBoundaries';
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
  // Build the composite path with each glyph pre-transformed into
  // node-local pixel coords. We previously relied on PIXI's
  // `composite.addPath(path, transform)` which works for primitives
  // (moveTo / lineTo / bezierCurveTo) but (a) emits a noisy
  // "unknown transform action closePath" warning per closePath in the
  // glyph and (b) produced visibly wrong placement on our pipeline —
  // strokes rendered at HarfBuzz design-unit scale instead of pixels.
  // Transforming SVG commands ourselves on the way in sidesteps both: the
  // outer GraphicsPath holds one flat instruction list of already-pixel
  // coords, no nested transform machinery runs.
  const composite = new GraphicsPath();
  for (const { run, baseX, baseY } of input.runs) {
    const fontScale = run.fontSize / input.upem;
    const text = run.text;
    // `glyphAdvances` is GRAPHEME-indexed (built per grapheme cluster in
    // wrap.ts / truncate.ts; read per grapheme in caretPosition.ts), so we
    // must walk grapheme clusters here too. Iterating UTF-16 code units
    // drifts the index for astral codepoints (emoji = 2 code units, 1
    // grapheme) and combining sequences (base+mark = 2 code units, 1
    // grapheme), which mispositions every subsequent glyph's stroke and reads
    // past the array end. `graphemeBoundaries` reuses the shared segmenter.
    const graphemeStarts = graphemeBoundaries(text);
    for (let g = 0; g < graphemeStarts.length; g++) {
      const start = graphemeStarts[g]!;
      const cp = text.codePointAt(start);
      if (cp === undefined) continue;
      const svgPath = input.codepointToPath.get(cp);
      if (!svgPath) continue;
      // glyphAdvances[g] = cumulative advance AFTER grapheme g.
      // Grapheme g's start x = glyphAdvances[g-1] (or 0 for g=0).
      const glyphX = g === 0 ? 0 : run.glyphAdvances[g - 1] ?? 0;
      const tx = baseX + glyphX;
      const ty = baseY;
      appendTransformedSvgPath(composite, svgPath, fontScale, -fontScale, tx, ty);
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

/**
 * Walk an SVG path string and emit transformed commands directly onto
 * `target`. Each (x, y) coord is mapped `(sx*x + tx, sy*y + ty)`. Supports
 * the absolute-form commands HarfBuzz emits for glyph outlines: M (moveto),
 * L (lineto), Q (quadratic bezier — TrueType-based fonts), C (cubic bezier
 * — CFF/OpenType), Z (closepath). Anything else gets a one-shot console
 * warning so a future HB upgrade surfaces loudly rather than silently
 * dropping coordinates. Strict whitelist beats lenient "do nothing":
 * silently dropping commands produces mysteriously-broken glyph outlines
 * (which is exactly what was happening before Q was added — Roboto's
 * curves all use Q, so letters rendered as vertical-stem-only skeletons).
 */
function appendTransformedSvgPath(
  target: GraphicsPath,
  svgPath: string,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
): void {
  const commandRegex = /([MLQCZmlqcz])\s*([^MLQCZmlqcz]*)/g;
  let match: RegExpExecArray | null;
  // First lowercase/unsupported command per path. Surfaced once after the
  // loop so a glyph with many bad commands doesn't flood the console.
  let firstUnsupportedCmd: string | null = null;
  while ((match = commandRegex.exec(svgPath)) !== null) {
    const cmd = match[1]!;
    const args = match[2]!;
    const nums = args.length === 0 ? [] : args.split(/[\s,]+/).filter(Boolean).map(Number);
    if (cmd === 'M' || cmd === 'L') {
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const px = sx * nums[i]! + tx;
        const py = sy * nums[i + 1]! + ty;
        if (cmd === 'M' && i === 0) {
          target.moveTo(px, py);
        } else {
          target.lineTo(px, py);
        }
      }
    } else if (cmd === 'Q') {
      for (let i = 0; i + 3 < nums.length; i += 4) {
        const cx = sx * nums[i]! + tx;
        const cy = sy * nums[i + 1]! + ty;
        const ex = sx * nums[i + 2]! + tx;
        const ey = sy * nums[i + 3]! + ty;
        target.quadraticCurveTo(cx, cy, ex, ey);
      }
    } else if (cmd === 'C') {
      for (let i = 0; i + 5 < nums.length; i += 6) {
        const c1x = sx * nums[i]! + tx;
        const c1y = sy * nums[i + 1]! + ty;
        const c2x = sx * nums[i + 2]! + tx;
        const c2y = sy * nums[i + 3]! + ty;
        const ex = sx * nums[i + 4]! + tx;
        const ey = sy * nums[i + 5]! + ty;
        target.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
      }
    } else if (cmd === 'Z' || cmd === 'z') {
      target.closePath();
    } else if (firstUnsupportedCmd === null) {
      // Lowercase relative commands (`m`/`l`/`q`/`c`) land here. HarfBuzz
      // v1.x always emits absolute uppercase (verified in sdfWorker.ts
      // header), but the regex includes lowercase so we catch a future
      // HB upgrade loudly rather than silently dropping coords. Capture
      // the FIRST occurrence per path; the post-loop warn emits once so
      // a font with many problematic glyphs doesn't spam the console at
      // frame rate.
      firstUnsupportedCmd = cmd;
    }
  }
  if (firstUnsupportedCmd !== null && typeof console !== 'undefined') {
    console.warn(
      `[buildStrokeGraphics] unsupported SVG path command '${firstUnsupportedCmd}' — glyph stroke will have gaps. HarfBuzz emits absolute-form M/L/Q/C/Z for glyph outlines; add support here if a richer command appears.`,
    );
  }
}
