import { expect, it } from 'vitest';
import {
  DEFAULT_BASE_FONT_SIZE,
  narrowBoolean,
  narrowColor,
  narrowDimension,
  narrowNumber,
  narrowPaint,
  narrowString,
} from '../../src/tokens/narrowing';
import type { ParsedLiteral } from '../../src/tokens/source/literalParsers';

function dimension(
  value: number,
  unit: 'px' | 'rem' | 'em' | '%' | null,
): ParsedLiteral {
  return { type: 'dimension', value, unit };
}

it('narrows pixels and unitless lengths independently of the document base', () => {
  expect(narrowDimension(dimension(24, 'px'), 20)).toBe(24);
  expect(narrowDimension(dimension(0, 'px'), 16)).toBe(0);
  expect(narrowDimension(dimension(8, null), 20)).toBe(8);
});

it('uses the supplied document base for relative lengths and the explicit fallback without a document', () => {
  const rem = dimension(1, 'rem');
  expect(narrowDimension(rem, 20)).toBe(20);
  expect(narrowDimension(rem, DEFAULT_BASE_FONT_SIZE)).toBe(16);
  expect(narrowDimension(dimension(0.5, 'rem'), 20)).toBe(10);
  expect(narrowDimension(dimension(0.5, 'em'), 20)).toBe(10);
});

it('narrows a percentage to a unitless ratio independently of the document base', () => {
  expect(narrowDimension(dimension(50, '%'), 24)).toBe(0.5);
  expect(narrowDimension(dimension(0, '%'), 24)).toBe(0);
  expect(narrowDimension(dimension(100, '%'), 24)).toBe(1);
});

it('narrows dimension values and leaves font weight independent of the document base', () => {
  expect(narrowNumber(dimension(16, 'px'), 20)).toBe(16);
  expect(narrowNumber(dimension(1, 'rem'), 20)).toBe(20);
  expect(narrowNumber(dimension(50, '%'), 20)).toBe(0.5);
  expect(narrowNumber({ type: 'fontWeight', value: 400 }, 20)).toBe(400);
  expect(narrowNumber({ type: 'fontWeight', value: 700 }, 16)).toBe(700);
});

it('preserves RGBA channels and alpha when wrapping color in a solid paint', () => {
  const rgba = { r: 0, g: 0.5, b: 1, a: 0.8 };
  const literal: ParsedLiteral = { type: 'color', rgba: { ...rgba } };
  expect(narrowColor(literal)).toEqual(rgba);
  const opaque = { r: 1, g: 0, b: 0, a: 1 };
  const opaqueLiteral: ParsedLiteral = { type: 'color', rgba: { ...opaque } };
  expect(narrowColor(opaqueLiteral)).toEqual(opaque);
  expect(narrowPaint(opaqueLiteral)).toEqual({ type: 'solid', color: opaque });
  expect(narrowPaint(literal)).toEqual({ type: 'solid', color: rgba });
});

it('returns both boolean values and keeps an authored empty string', () => {
  expect(narrowBoolean({ type: 'boolean', value: true })).toBe(true);
  expect(narrowBoolean({ type: 'boolean', value: false })).toBe(false);
  expect(narrowString({ type: 'string', value: 'Inter' })).toBe('Inter');
  expect(narrowString({ type: 'string', value: '' })).toBe('');
});

it('preserves the typed literal boundary instead of coercing values between types', () => {
  const length = dimension(16, 'px');
  expect(() => narrowDimension({ type: 'string', value: '16px' }, 16)).toThrow(
    'narrowDimension',
  );
  expect(() => narrowNumber({ type: 'string', value: '16px' }, 16)).toThrow(
    'narrowNumber',
  );
  expect(() => narrowColor(length)).toThrow('narrowColor');
  expect(() => narrowColor({ type: 'string', value: 'red' })).toThrow(
    'narrowColor',
  );
  expect(() => narrowPaint(length)).toThrow('narrowColor');
  expect(() => narrowBoolean(dimension(1, 'px'))).toThrow('narrowBoolean');
  expect(() => narrowBoolean({ type: 'string', value: 'true' })).toThrow(
    'narrowBoolean',
  );
  expect(() => narrowString(length)).toThrow('narrowString');
  expect(() => narrowString({ type: 'boolean', value: true })).toThrow(
    'narrowString',
  );
});
