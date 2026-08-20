import type { RGBA, Paint } from '@repo/paint';
import type { ParsedLiteral } from './source/literalParsers';

/**
 * Convert a parsed dimension literal to a px number. This is where "a Token
 * always resolves to px" is actually true — every other layer either produces
 * one of these literals or consumes the number this returns.
 *
 * `em` is read as `rem` deliberately: the Token model has no cascade to measure
 * an `em` against, and refusing it would reject every imported file that
 * carries one. Tokens Studio makes the same substitution.
 *
 * `%` is a RATIO, so it divides by a hundred rather than dropping its unit.
 * That is what lets a percent compose — `50% * 20px` is 10 — and it is the one
 * place this model deliberately parts company with both reference tools, which
 * turn `50%` into a bare 50 and silently change what it means.
 *
 * TODO(token-base-font-size): 16 is the hardcoded fallback here and at every
 * other `baseFontSize = 16` in this package. It is meant to become a canvas
 * setting — the properties panel with nothing selected, beside the
 * screen-reader options — at which point the document's value threads through
 * `TokenStore` and these defaults become the value used when there is no
 * document, not the value used always. Worth knowing before implementing it:
 * nobody in the ecosystem has shipped a working configurable base. Penpot has
 * the field and the UI, but its resolver never reads it.
 */
export function narrowDimension(literal: ParsedLiteral, baseFontSize = 16): number {
  if (literal.type !== 'dimension') throw new Error(`narrowDimension: got ${literal.type}`);
  if (literal.unit === 'rem' || literal.unit === 'em') return literal.value * baseFontSize;
  if (literal.unit === '%') return literal.value / 100;
  return literal.value;
}

export function narrowColor(literal: ParsedLiteral): RGBA {
  if (literal.type !== 'color') throw new Error(`narrowColor: got ${literal.type}`);
  return literal.rgba;
}

/**
 * Narrow a resolved color literal to a `Paint`.
 */
export function narrowPaint(literal: ParsedLiteral): Paint {
  return { type: 'solid', color: narrowColor(literal) };
}

export function narrowBoolean(literal: ParsedLiteral): boolean {
  if (literal.type !== 'boolean') throw new Error(`narrowBoolean: got ${literal.type}`);
  return literal.value;
}

export function narrowString(literal: ParsedLiteral): string {
  if (literal.type !== 'string') throw new Error(`narrowString: got ${literal.type}`);
  return literal.value;
}

/**
 * Narrow a parsed literal to a number. Handles dimension (with optional
 * baseFontSize for rem/em) and fontWeight literals.
 */
export function narrowNumber(literal: ParsedLiteral, baseFontSize = 16): number {
  if (literal.type === 'dimension') return narrowDimension(literal, baseFontSize);
  if (literal.type === 'fontWeight') return literal.value;
  throw new Error(`narrowNumber: got ${literal.type}`);
}

export function narrowRGBA(literal: ParsedLiteral): RGBA {
  return narrowColor(literal);
}
