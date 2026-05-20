import { parseDeclarations } from './cssDeclarations';
import { parseFontFamily } from './parseFontFamily';

export type TextAnchor = 'start' | 'middle' | 'end';

/**
 * Project a `ResolvedStyle` onto an `InheritedStyle` — i.e. the subset of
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
    textAnchor: s.textAnchor,
  };
}

export interface ResolvedStyle {
  /** Raw fill value — keyword (`none`, `currentColor`), color string, or `url(#id)`. */
  fill: string;
  stroke: string;
  strokeWidth: number;
  fillRule: 'nonzero' | 'evenodd';
  opacity: number;
  fillOpacity: number;
  strokeOpacity: number;
  currentColor: string;
  /** CSS-inherited font props (used by `<text>` resolution; ignored elsewhere). */
  fontFamily: string;
  fontSize: number;
  textAnchor: TextAnchor;
}

export interface InheritedStyle {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  fillOpacity?: number;
  strokeOpacity?: number;
  fillRule?: 'nonzero' | 'evenodd';
  currentColor?: string;
  fontFamily?: string;
  fontSize?: number;
  textAnchor?: TextAnchor;
}

const DEFAULTS: ResolvedStyle = {
  fill: 'black',
  stroke: 'none',
  strokeWidth: 1,
  fillRule: 'nonzero',
  opacity: 1,
  fillOpacity: 1,
  strokeOpacity: 1,
  currentColor: '#000',
  fontFamily: 'Inter',
  fontSize: 16,
  textAnchor: 'start',
};

function n(v: string | undefined, fallback: number): number {
  if (v === undefined) return fallback;
  const parsed = parseFloat(v);
  return Number.isFinite(parsed) ? parsed : fallback;
}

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

  const currentColor = inherited.currentColor ?? attrs.color ?? DEFAULTS.currentColor;

  // CSS-derived presentation attributes use case-insensitive keyword
  // matching per the CSS spec (and browsers honour it for SVG too —
  // `fill-rule="EVENODD"` renders correctly in Chrome / Firefox). The
  // inherited side is already normalised by a previous resolveStyle
  // call, so lowercasing here is enough.
  const textAnchorRaw = pick('text-anchor', inherited.textAnchor ?? DEFAULTS.textAnchor).toLowerCase();
  const textAnchor: TextAnchor =
    textAnchorRaw === 'middle' || textAnchorRaw === 'end' ? textAnchorRaw : 'start';

  // Validate fill-rule against the engine's `'nonzero' | 'evenodd'` union
  // — a raw `pick` + cast would let any garbage string leak into
  // `PathComponent.fillRule` and break the invariant downstream.
  const fillRuleRaw = pick('fill-rule', inherited.fillRule ?? DEFAULTS.fillRule).toLowerCase();
  const fillRule: ResolvedStyle['fillRule'] = fillRuleRaw === 'evenodd' ? 'evenodd' : 'nonzero';

  return {
    fill: pick('fill', inherited.fill ?? DEFAULTS.fill),
    stroke: pick('stroke', inherited.stroke ?? DEFAULTS.stroke),
    strokeWidth: n(
      inline['stroke-width'] ?? attrs['stroke-width'] ?? stylesheet['stroke-width'],
      inherited.strokeWidth ?? DEFAULTS.strokeWidth,
    ),
    fillRule,
    opacity: n(
      inline['opacity'] ?? attrs['opacity'] ?? stylesheet['opacity'],
      inherited.opacity ?? DEFAULTS.opacity,
    ),
    fillOpacity: n(
      inline['fill-opacity'] ?? attrs['fill-opacity'] ?? stylesheet['fill-opacity'],
      inherited.fillOpacity ?? DEFAULTS.fillOpacity,
    ),
    strokeOpacity: n(
      inline['stroke-opacity'] ?? attrs['stroke-opacity'] ?? stylesheet['stroke-opacity'],
      inherited.strokeOpacity ?? DEFAULTS.strokeOpacity,
    ),
    currentColor,
    // Raw font-family may be `"Bebas Neue", Arial, sans-serif` — pick the
    // primary intended font, strip quotes, skip CSS generic fallbacks. The
    // inherited value is already cleaned by an earlier resolveStyle call,
    // so we don't double-process; we only parse the raw attribute.
    fontFamily: parseFontFamily(
      inline['font-family'] ?? attrs['font-family'] ?? stylesheet['font-family'],
      inherited.fontFamily ?? DEFAULTS.fontFamily,
    ),
    fontSize: n(
      inline['font-size'] ?? attrs['font-size'] ?? stylesheet['font-size'],
      inherited.fontSize ?? DEFAULTS.fontSize,
    ),
    textAnchor,
  };
}
