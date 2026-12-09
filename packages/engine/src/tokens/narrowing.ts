import type { RGBA, Paint } from '@repo/paint';
import type { ParsedLiteral } from './source/literalParsers';

/**
 * The base font size to measure a `rem` against when there is NO document to
 * ask — a bare token map resolved on its own, a codec reading a file that
 * carries no `metadata.baseFontSize`, an import validator.
 *
 * A document does have the setting: it is per-document, authored in
 * Preferences and read back through `TokenStore.getBaseFontSize()`. So this is
 * the value used when there is nothing to read it from — never the value used
 * always. Reaching for it inside a function that was handed a document (or a
 * resolution context built from one) is the bug it exists to make visible.
 */
export const DEFAULT_BASE_FONT_SIZE = 16;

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
 * `baseFontSize` is REQUIRED, and that is the point. It used to default to 16,
 * and the default WAS the defect: the write path threaded the document's
 * setting while every read-path caller that forgot to silently got 16, so the
 * Tokens panel showed one number for `1rem` and the canvas got another. A
 * caller with genuinely no document passes `DEFAULT_BASE_FONT_SIZE` and says so
 * at the call site.
 *
 * (Worth knowing, since it is why this went unnoticed: nobody in the ecosystem
 * has shipped a working configurable base. Penpot has the field and the UI, and
 * its resolver never reads it.)
 */
export function narrowDimension(
  literal: ParsedLiteral,
  baseFontSize: number,
): number {
  if (literal.type !== 'dimension')
    throw new Error(`narrowDimension: got ${literal.type}`);
  if (literal.unit === 'rem' || literal.unit === 'em')
    return literal.value * baseFontSize;
  if (literal.unit === '%') return literal.value / 100;
  return literal.value;
}

export function narrowColor(literal: ParsedLiteral): RGBA {
  if (literal.type !== 'color')
    throw new Error(`narrowColor: got ${literal.type}`);
  return literal.rgba;
}

/**
 * Narrow a resolved color literal to a `Paint`.
 */
export function narrowPaint(literal: ParsedLiteral): Paint {
  return { type: 'solid', color: narrowColor(literal) };
}

export function narrowBoolean(literal: ParsedLiteral): boolean {
  if (literal.type !== 'boolean')
    throw new Error(`narrowBoolean: got ${literal.type}`);
  return literal.value;
}

export function narrowString(literal: ParsedLiteral): string {
  if (literal.type !== 'string')
    throw new Error(`narrowString: got ${literal.type}`);
  return literal.value;
}

/**
 * Narrow a parsed literal to a number. Handles dimension (which needs
 * `baseFontSize` for rem/em) and fontWeight literals (which never do — the
 * argument is still required, so one narrowing call reads like the next and a
 * caller cannot decide per literal whether the document's setting matters).
 */
export function narrowNumber(
  literal: ParsedLiteral,
  baseFontSize: number,
): number {
  if (literal.type === 'dimension')
    return narrowDimension(literal, baseFontSize);
  if (literal.type === 'fontWeight') return literal.value;
  throw new Error(`narrowNumber: got ${literal.type}`);
}

export function narrowRGBA(literal: ParsedLiteral): RGBA {
  return narrowColor(literal);
}
