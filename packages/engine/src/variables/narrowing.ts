import type { RGBA, Paint } from '@repo/paint';
import type { ParsedLiteral } from './source/literalParsers';

/**
 * Convert a parsed dimension literal to a px number.
 * rem/em multiply by baseFontSize. % divides by 100.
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

export function narrowFontWeight(literal: ParsedLiteral): number {
  if (literal.type !== 'fontWeight') throw new Error(`narrowFontWeight: got ${literal.type}`);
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

/**
 * Narrow a parsed literal to number | string. Used for fontWeight (which
 * can be a keyword string or a numeric value).
 */
export function narrowNumberOrString(literal: ParsedLiteral): number | string {
  if (literal.type === 'dimension') return literal.value;
  if (literal.type === 'fontWeight') return literal.value;
  if (literal.type === 'string') return literal.value;
  throw new Error(`narrowNumberOrString: got ${literal.type}`);
}

/**
 * Narrow a parsed literal to string | string[]. Used for fontFamily
 * which can be a single string or an array.
 */
export function narrowStringOrArray(literal: ParsedLiteral): string | string[] {
  if (literal.type === 'string') return literal.value;
  throw new Error(`narrowStringOrArray: got ${literal.type}`);
}

export function narrowRGBA(literal: ParsedLiteral): RGBA {
  return narrowColor(literal);
}
