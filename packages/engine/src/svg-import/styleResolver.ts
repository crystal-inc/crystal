import type { FillRule } from '../nodes/types';
import {
  DEFAULT_TEXT_FONT_SIZE,
  canonicalizeTextFontSize,
} from '../nodes/text/textCreationProperties';
import { parseDeclarations } from './cssDeclarations';
import { parseFontFamily } from './parseFontFamily';
import { parseFontWeightName } from '../nodes/text/fontStyleName';

type TextAnchor = 'start' | 'middle' | 'end';
type FontStyle = 'normal' | 'italic';

/**
 * Project a `ResolvedStyle` onto an `InheritedStyle`, i.e. the subset of
 * fields children read off the parent chain. Used wherever a container
 * (`<svg>`, `<g>`) needs to seed its descendants' inheritance scope.
 */
export function toInheritedStyle(s: ResolvedStyle): InheritedStyle {
  return {
    fill: s.fill,
    stroke: s.stroke,
    strokeWidth: s.strokeWidth,
    opacity: s.opacity,
    fillOpacity: s.fillOpacity,
    strokeOpacity: s.strokeOpacity,
    fillRule: s.fillRule,
    currentColor: s.currentColor,
    fontFamily: s.fontFamily,
    fontSize: s.fontSize,
    fontWeight: s.fontWeight,
    fontStyle: s.fontStyle,
    textAnchor: s.textAnchor,
  };
}

export interface ResolvedStyle {
  /** Raw fill value: keyword (`none`, `currentColor`), color string, or `url(#id)`. */
  fill: string;
  stroke: string;
  strokeWidth: number;
  /**
   * `vector-effect: non-scaling-stroke`: the stroke keeps its authored width
   * whatever transform draws the element. Not inherited, as in SVG.
   */
  nonScalingStroke: boolean;
  fillRule: FillRule;
  opacity: number;
  fillOpacity: number;
  strokeOpacity: number;
  currentColor: string;
  /** CSS-inherited font props (used by `<text>` resolution; ignored elsewhere). */
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: FontStyle;
  textAnchor: TextAnchor;
}

export interface InheritedStyle {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  fillOpacity?: number;
  strokeOpacity?: number;
  fillRule?: FillRule;
  currentColor?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  fontStyle?: FontStyle;
  textAnchor?: TextAnchor;
}

const DEFAULTS: ResolvedStyle = {
  fill: 'black',
  stroke: 'none',
  strokeWidth: 1,
  nonScalingStroke: false,
  fillRule: 'nonzero',
  opacity: 1,
  fillOpacity: 1,
  strokeOpacity: 1,
  currentColor: '#000',
  fontFamily: 'Inter',
  fontSize: DEFAULT_TEXT_FONT_SIZE,
  fontWeight: 400,
  fontStyle: 'normal',
  textAnchor: 'start',
};

/**
 * Read an SVG/CSS `font-weight`: a number or a weight name. The relative
 * keywords `bolder` / `lighter` read as bold / regular. An unparseable value
 * falls back to the inherited weight.
 */
function normalizeFontWeight(
  raw: string | undefined,
  fallback: number,
): number {
  if (raw === undefined) return fallback;
  const lower = raw.trim().toLowerCase();
  if (lower === 'bolder') return 700;
  if (lower === 'lighter') return 400;
  return parseFontWeightName(lower) ?? fallback;
}

/** Normalize `font-style`: `italic`/`oblique` → italic, `normal` → normal. */
function normalizeFontStyle(
  raw: string | undefined,
  fallback: FontStyle,
): FontStyle {
  if (raw === undefined) return fallback;
  const lower = raw.trim().toLowerCase();
  if (lower === 'italic' || lower === 'oblique') return 'italic';
  if (lower === 'normal') return 'normal';
  return fallback;
}

function n(v: string | undefined, fallback: number): number {
  if (v === undefined) return fallback;
  const parsed = parseFloat(v);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Pick a CSS keyword value with case-insensitive matching against an
 * allowed set, falling back to a default when the raw value is unknown.
 *
 * Per CSS spec all keyword values are case-insensitive: `fill-rule="EVENODD"`
 * is valid SVG and browsers render it correctly. This helper normalises
 * the comparison so consumers can keep their accepted-values set in
 * canonical lowercase form without worrying about input casing.
 */
function pickEnum<T extends string>(
  raw: string,
  allowed: ReadonlySet<T>,
  fallback: T,
): T {
  const lower = raw.toLowerCase() as T;
  return allowed.has(lower) ? lower : fallback;
}

const TEXT_ANCHORS: ReadonlySet<TextAnchor> = new Set([
  'start',
  'middle',
  'end',
]);
const FILL_RULES: ReadonlySet<ResolvedStyle['fillRule']> = new Set([
  'nonzero',
  'evenodd',
]);

/**
 * Resolve the style of one SVG element given its presentation attributes,
 * an optional stylesheet-derived declaration bag, and the inherited style
 * from the parent chain.
 *
 * Precedence (highest wins):
 *   inline `style="..."` > presentation attrs > stylesheet rules > inherited > defaults.
 *
 * `stylesheet` is whatever `<style>` block rules matched this element
 * (selector matching happens in `styleSheet.ts`). Passing `{}` is fine when
 * the document has no `<style>` block.
 */
export function resolveStyle(
  attrs: Record<string, string | undefined>,
  inherited: InheritedStyle,
  stylesheet: Record<string, string> = {},
): ResolvedStyle {
  const inline = parseDeclarations(attrs.style);
  const pick = (key: string, fallback: string): string =>
    inline[key] ?? attrs[key] ?? stylesheet[key] ?? fallback;

  // `color` follows the same inline > attr > stylesheet > inherited > default
  // precedence as the other slots: `pick` it so `style="color: red"` and
  // a `<style>.cls { color: red }` rule both seed `currentColor` correctly.
  const currentColor = pick(
    'color',
    inherited.currentColor ?? DEFAULTS.currentColor,
  );

  const textAnchor = pickEnum(
    pick('text-anchor', inherited.textAnchor ?? DEFAULTS.textAnchor),
    TEXT_ANCHORS,
    'start',
  );
  const fillRule = pickEnum(
    pick('fill-rule', inherited.fillRule ?? DEFAULTS.fillRule),
    FILL_RULES,
    'nonzero',
  );

  return {
    fill: pick('fill', inherited.fill ?? DEFAULTS.fill),
    stroke: pick('stroke', inherited.stroke ?? DEFAULTS.stroke),
    strokeWidth: n(
      inline['stroke-width'] ??
        attrs['stroke-width'] ??
        stylesheet['stroke-width'],
      inherited.strokeWidth ?? DEFAULTS.strokeWidth,
    ),
    nonScalingStroke:
      pick('vector-effect', 'none').trim().toLowerCase() ===
      'non-scaling-stroke',
    fillRule,
    opacity: n(
      inline['opacity'] ?? attrs['opacity'] ?? stylesheet['opacity'],
      inherited.opacity ?? DEFAULTS.opacity,
    ),
    fillOpacity: n(
      inline['fill-opacity'] ??
        attrs['fill-opacity'] ??
        stylesheet['fill-opacity'],
      inherited.fillOpacity ?? DEFAULTS.fillOpacity,
    ),
    strokeOpacity: n(
      inline['stroke-opacity'] ??
        attrs['stroke-opacity'] ??
        stylesheet['stroke-opacity'],
      inherited.strokeOpacity ?? DEFAULTS.strokeOpacity,
    ),
    currentColor,
    // Raw font-family may be `"Bebas Neue", Arial, sans-serif`: pick the
    // primary intended font, strip quotes, skip CSS generic fallbacks. The
    // inherited value is already cleaned by an earlier resolveStyle call,
    // so we don't double-process; we only parse the raw attribute.
    fontFamily: parseFontFamily(
      inline['font-family'] ??
        attrs['font-family'] ??
        stylesheet['font-family'],
      inherited.fontFamily ?? DEFAULTS.fontFamily,
    ),
    fontSize:
      canonicalizeTextFontSize(
        n(
          inline['font-size'] ?? attrs['font-size'] ?? stylesheet['font-size'],
          inherited.fontSize ?? DEFAULTS.fontSize,
        ),
      ) ?? DEFAULT_TEXT_FONT_SIZE,
    fontWeight: normalizeFontWeight(
      inline['font-weight'] ??
        attrs['font-weight'] ??
        stylesheet['font-weight'],
      inherited.fontWeight ?? DEFAULTS.fontWeight,
    ),
    fontStyle: normalizeFontStyle(
      inline['font-style'] ?? attrs['font-style'] ?? stylesheet['font-style'],
      inherited.fontStyle ?? DEFAULTS.fontStyle,
    ),
    textAnchor,
  };
}
