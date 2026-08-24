/// <reference types="@figma/plugin-typings" />
import { type Stroke, stroke } from '../../stroke';
import { Unavailable } from '../../errors';
import {
  FIGMA_PAINT_KINDS,
  FIGMA_STROKE_ALIGNS,
  readFigmaStrokeAlign,
  type StrokeAlign,
} from '../../vocabulary/figma';
import { hexToFigmaRGB, figmaRGBToHex } from './color';
import { neutralCapToFigma, figmaCapToNeutral } from './strokeDash';

/**
 * Figma's stroke alignment enum (the `strokeAlign` node property). Structurally the
 * neutral `Stroke.align` UPPERCASED — a lossless 1:1 map in both directions. The
 * three spellings are the shared table's own, so this type cannot name a value the
 * table does not carry.
 */
export type FigmaStrokeAlign = (typeof FIGMA_STROKE_ALIGNS)[StrokeAlign]['figma'];

/**
 * ONE figma stroke, reified as a single object.
 *
 * Figma has NO single stroke type — a node carries `strokes: Paint[]` +
 * `strokeWeight` + `strokeAlign` + `dashPattern` + `strokeCap` as separate props.
 * The neutral {@link Stroke} is a single SOLID-color stroke, so we mirror it as ONE
 * figma paint plus the scalar stroke props the adapter would spread onto a node.
 * `paint` is the ambient figma `Paint` (a `SOLID` for a neutral stroke); `dashPattern`
 * / `cap` ride only when the stroke is actually dashed.
 */
export interface FigmaStroke {
  paint: Paint;
  /** figma `strokeWeight`. */
  weight: number;
  /** figma `strokeAlign`. */
  align: FigmaStrokeAlign;
  /** figma `dashPattern` — present only when dashed. */
  dashPattern?: number[];
  /** figma `strokeCap` — the dash end cap; present only when dashed. */
  cap?: StrokeCap;
  /**
   * figma's individual per-side weights (`strokeTopWeight` / `strokeRightWeight` /
   * `strokeBottomWeight` / `strokeLeftWeight` — `IndividualStrokesMixin` on rect /
   * frame-like nodes). Present only when the neutral stroke is genuinely per-side;
   * `weight` remains the uniform baseline (figma's `strokeWeight`).
   */
  perSideWeight?: { top: number; right: number; bottom: number; left: number };
}

/** True when all four sides carry the same width (an effectively-uniform per-side weight). */
function sidesAllEqual(w: { top: number; right: number; bottom: number; left: number }): boolean {
  return w.top === w.right && w.right === w.bottom && w.bottom === w.left;
}

/**
 * Neutral align → figma `strokeAlign`. Total 1:1 (an uppercasing), and the
 * decision lives in `vocabulary/figma`, shared with Crystal's `.fig` importer.
 */
function neutralAlignToFigma(align: StrokeAlign): FigmaStrokeAlign {
  return FIGMA_STROKE_ALIGNS[align].figma;
}

/**
 * Figma `strokeAlign` → neutral align, from the same shared table.
 *
 * The `?? 'center'` is unreachable through the declared parameter type — the type
 * IS the table's three spellings — and is defence against the value figma actually
 * hands over at runtime, which the SDK does not control. `center` is both figma's
 * own default and the `.fig` importer's fallback for the same input, so the two
 * paths agree on the unreachable branch as well as the reachable ones.
 */
function figmaAlignToNeutral(align: FigmaStrokeAlign): StrokeAlign {
  return readFigmaStrokeAlign(align) ?? 'center';
}

/**
 * Neutral {@link Stroke} → {@link FigmaStroke}. The neutral color + its own alpha +
 * the paint-level `opacity` all fold into the figma `SOLID` paint's single opacity
 * (figma has no separate stroke opacity — the SAME fold {@link convertPaintToFigma}'s
 * solid case does). `align` defaults to `center`. Dash `pattern` + `cap` map 1:1.
 *
 * Loud degrade: figma's `dashPattern` is a bare `number[]` with NO phase/offset, so a
 * non-zero {@link Stroke.dashPhase} cannot round-trip → typed {@link Unavailable}
 * rather than a silent drop (a `0` / absent phase is the figma default, so it maps).
 */
export function convertStrokeToFigma(s: Stroke): FigmaStroke {
  if (s.dashPhase !== undefined && s.dashPhase !== 0) {
    throw new Unavailable(
      'node.solidStroke',
      'figma',
      `figma strokes carry no dash phase/offset; cannot represent dashPhase ${s.dashPhase}`,
    );
  }
  const { color, opacity } = hexToFigmaRGB(s.color);
  const paint: Paint = { type: FIGMA_PAINT_KINDS.solid.figma, color, opacity: opacity * (s.opacity ?? 1) };
  const out: FigmaStroke = { paint, weight: s.width, align: neutralAlignToFigma(s.align ?? 'center') };
  if (s.dashPattern !== undefined && s.dashPattern.length > 0) {
    out.dashPattern = [...s.dashPattern];
    if (s.dashCap !== undefined) out.cap = neutralCapToFigma(s.dashCap);
  }
  // Per-side widths land on figma's individual weights; `weight` stays the baseline.
  if (s.perSideWidth !== undefined) out.perSideWeight = { ...s.perSideWidth };
  return out;
}

/**
 * Inverse of {@link convertStrokeToFigma}: a {@link FigmaStroke} back to neutral. The
 * `SOLID` paint's rgb + opacity fold into a `#rrggbb(aa)` hex (matching the figma
 * paint read path); `align` lowercases; dash `pattern` + `cap` map 1:1.
 *
 * Loud degrade: the neutral `Stroke` is SOLID-color only, so a figma stroke painted
 * with a gradient/image/etc. paint has no neutral shape → typed {@link Unavailable}
 * (the never-silent read degrade), never a dropped or fabricated stroke.
 */
export function convertStrokeToNeutral(fs: FigmaStroke): Stroke {
  if (fs.paint.type !== FIGMA_PAINT_KINDS.solid.figma) {
    throw new Unavailable(
      'node.solidStroke',
      'figma',
      `neutral stroke is solid-color only; cannot read a figma ${fs.paint.type} stroke`,
    );
  }
  const dashed = fs.dashPattern !== undefined && fs.dashPattern.length > 0;
  // Individual weights read back as per-side ONLY when they genuinely differ;
  // an all-equal set collapses to the scalar `width` (mirrors collapseStrokeWeight),
  // so a uniform stroke round-trips byte-stable without a spurious per-side field.
  const perSide = fs.perSideWeight !== undefined && !sidesAllEqual(fs.perSideWeight) ? fs.perSideWeight : undefined;
  return stroke({
    color: figmaRGBToHex(fs.paint.color, fs.paint.opacity ?? 1),
    width: fs.weight,
    align: figmaAlignToNeutral(fs.align),
    ...(dashed ? { dashPattern: [...fs.dashPattern!] } : {}),
    ...(dashed && fs.cap !== undefined ? { dashCap: figmaCapToNeutral(fs.cap) } : {}),
    ...(perSide !== undefined ? { perSideWidth: { ...perSide } } : {}),
  });
}
