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
 *   - Each glyph translates to its pen position `(baseX + penX, baseY)` then
 *     scales by `(fontScale, -fontScale)` where `fontScale = fontSize/upem`.
 *   - The negative Y scale flips HB's y-UP into PIXI's y-DOWN.
 *
 * Pen advance — MUST match the fill, glyph-for-glyph:
 *   The fill is a `PIXI.BitmapText`; PixiJS positions each glyph by the
 *   ATLAS `xAdvance` (msdf-bmfont, integer units at the bake size) plus
 *   `letterSpacing` once per glyph. So the stroke advances its pen the SAME
 *   way — `penX += atlasAdvance * (fontSize/advanceFontSize) + letterSpacing`
 *   — reading the advance from the same BitmapFont via `advanceForCodepoint`.
 *   Using the layout's Canvas2D `glyphAdvances` here (the old approach) drifted
 *   from the fill: the base advances differ by atlas rounding AND the layout
 *   carried one letterSpacing gap fewer, so the stroke crept left, badly with
 *   letter-spacing. The glyph SHAPE still comes from HarfBuzz (upem); only the
 *   pen advance is atlas-sourced.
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
  /**
   * Defaults to 'round'. Glyph outlines have very acute interior angles (the V
   * of 'y', diagonal→tail junctions, etc.); a 'miter' join shoots a long spike
   * into those notches (up to miterLimit) and fills them with stroke colour —
   * the self-overlap pileup. 'round' keeps junctions clean. (A proper Figma-
   * style fix renders the stroke as a filled offset region; round joins are the
   * cheap win that removes the worst artifact.)
   */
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
  /** Font's units-per-em (typically 1000 or 2048) — scales the glyph SHAPE. */
  upem: number;
  /**
   * Atlas xAdvance per codepoint, in `advanceFontSize` units — read from the
   * SAME `BitmapFont` PixiJS paints the fill from, so the stroke pen advances
   * glyph-for-glyph with the fill. Returns `undefined` for codepoints the font
   * doesn't have (PixiJS skips those entirely; we mirror that).
   */
  advanceForCodepoint: (codepoint: number) => number | undefined;
  /** Bake/measurement size the advances are expressed in (BitmapFont.baseMeasurementFontSize). */
  advanceFontSize: number;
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
    // Two independent scales: the glyph SHAPE is HarfBuzz design units (upem);
    // the pen ADVANCE is atlas units (advanceFontSize) — see header.
    const fontScale = run.fontSize / input.upem;
    const advScale = run.fontSize / input.advanceFontSize;
    const text = run.text;
    // Walk grapheme clusters (not UTF-16 units) so astral codepoints + combining
    // sequences map to one pen step each — same segmentation PixiJS's BitmapText
    // uses for the fill, so the stroke stays in lockstep.
    const graphemeStarts = graphemeBoundaries(text);
    let penX = 0;
    for (let g = 0; g < graphemeStarts.length; g++) {
      const start = graphemeStarts[g]!;
      const cp = text.codePointAt(start);
      if (cp === undefined) continue;
      // Advance from the SAME BitmapFont the fill uses. A codepoint absent from
      // the font is skipped wholesale by PixiJS (no glyph, no advance, no
      // letterSpacing); mirror that so the pen never drifts off the fill.
      const advanceUnits = input.advanceForCodepoint(cp);
      if (advanceUnits === undefined) continue;
      const svgPath = input.codepointToPath.get(cp);
      if (svgPath) {
        appendTransformedSvgPath(composite, svgPath, fontScale, -fontScale, baseX + penX, baseY);
      }
      // Advance the pen AFTER placing this glyph — letterSpacing once per glyph,
      // matching PixiJS's `Σ(xAdvance·scale + letterSpacing)` cumulative.
      penX += advanceUnits * advScale + run.letterSpacing;
    }
  }

  return new Graphics()
    .path(composite)
    .stroke({
      width: input.stroke.width,
      color: input.stroke.tint,
      alpha: input.stroke.alpha,
      alignment: strokePositionToAlignment(input.stroke.position),
      // Round joins by default — see ResolvedTextStroke.join: avoids the miter
      // spike that fills acute glyph junctions ('y' V, diagonal→tail) with
      // stroke colour.
      join: input.stroke.join ?? 'round',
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
