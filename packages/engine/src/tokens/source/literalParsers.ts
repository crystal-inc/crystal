import type { TokenType } from '../types';
import { parseUnitValue } from '../resolution/units';
import { cssToRgba } from '@repo/paint';
import type { RGBA } from '@repo/paint';

/**
 * The literal grammar a source string is read with.
 *
 * Deliberately WIDER than `TokenType`. A Property leg and a composite KEYWORD
 * part each have a literal grammar without being a Token type anybody can
 * author: `appearance.visible` reads `true`/`false`, and Shadow's `blendMode`
 * reads a bare keyword. Parsing is a grammar question, not a model question,
 * and conflating the two is what made `string` and `boolean` look like Token
 * types in the first place.
 */
export type TokenSourceGrammar = TokenType | 'boolean' | 'keyword';

export type ParsedLiteral =
  | { type: 'dimension'; value: number; unit: 'px' | 'rem' | 'em' | '%' | null }
  | { type: 'color'; rgba: RGBA }
  | { type: 'string'; value: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'fontWeight'; value: number };

const FONT_WEIGHT_KEYWORDS: Record<string, number> = {
  thin: 100, hairline: 100,
  extralight: 200, ultralight: 200,
  light: 300,
  normal: 400, regular: 400,
  medium: 500,
  semibold: 600, demibold: 600,
  bold: 700,
  extrabold: 800, ultrabold: 800,
  black: 900, heavy: 900,
};

const DIMENSION_TYPES = new Set<TokenSourceGrammar>([
  'dimension', 'sizing', 'spacing',
  'borderRadius', 'strokeWidth',
  'fontSize', 'letterSpacing',
  'opacity', 'number',
]);

export function parseLiteral(
  source: string,
  type: TokenSourceGrammar,
): ParsedLiteral | null {
  if (DIMENSION_TYPES.has(type)) {
    const u = parseUnitValue(source);
    if (!u) return null;
    return { type: 'dimension', value: u.value, unit: u.unit };
  }

  if (type === 'color') {
    const rgba = cssToRgba(source);
    if (!rgba) return null;
    // TODO(token-color-opacity): a standalone colour Token has no opacity
    // CONCEPT — the authoring field takes six hex digits, so alpha cannot be
    // typed into one. It is not refused HERE, though, and that distinction is
    // load-bearing: this grammar also serves a shadow's `color` part, whose
    // whole point is alpha (the registry's own default shadow is `#00000040`).
    // Rejecting alpha at the grammar would make the default shadow
    // unrepresentable.
    //
    // Alpha therefore arrives only from an import or a composite part, and is
    // read alpha-LAST, per CSS. Worth knowing before opacity is modelled:
    // Tokens Studio DOCUMENTS `#RRGGBBAA` as alpha-first, so a file authored
    // against that reading imports with its colour channels rotated. Settle
    // that with a test against a real exported file, not against the docs.
    return { type: 'color', rgba };
  }

  if (type === 'boolean') {
    const lower = source.toLowerCase();
    if (lower === 'true') return { type: 'boolean', value: true };
    if (lower === 'false') return { type: 'boolean', value: false };
    return null;
  }

  if (type === 'fontWeight') {
    const lower = source.toLowerCase();
    if (FONT_WEIGHT_KEYWORDS[lower] !== undefined) {
      return { type: 'fontWeight', value: FONT_WEIGHT_KEYWORDS[lower]! };
    }
    const n = Number(source);
    if (Number.isFinite(n)) return { type: 'fontWeight', value: n };
    return null;
  }

  // string-like parts and types (fontFamily, textCase, textDecoration, and the
  // enumerated keyword parts of a composite, which have no Token type of their
  // own and therefore reach this grammar without one).
  return { type: 'string', value: source };
}

/**
 * A finite number written the way `parseLiteral` reads it back.
 *
 * `String(n)` switches to exponential notation below 1e-6 (`String(1e-7)` is
 * `"1e-7"`), and the dimension grammar has no exponent — so a caller that
 * stringifies a small number hands the parser something it must reject, and the
 * edit that produced it is dropped. A percent field reaches that range as soon
 * as someone types `0.00001`, since the field divides by a hundred.
 *
 * The inverse of the parser belongs beside it: the grammar owns both directions,
 * or the next caller invents its own formatting and drifts.
 */
export function formatNumberLiteral(value: number): string {
  const plain = String(value);
  if (!plain.includes('e') && !plain.includes('E')) return plain;
  // 20 fractional digits is past double precision, so nothing is lost that
  // `String` would have kept; the trailing zeros it pads with are then dropped.
  return value
    .toFixed(20)
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
}
