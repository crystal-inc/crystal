import { describe, it, expect } from 'vitest';
import {
  DEFAULT_BASE_FONT_SIZE,
  narrowDimension,
  narrowColor,
  narrowBoolean,
  narrowString,
  narrowNumber,
  narrowPaint,
} from '../../src/tokens/narrowing';
import type { ParsedLiteral } from '../../src/tokens/source/literalParsers';

// ─── helpers ──────────────────────────────────────────────────────────────────

function dim(value: number, unit: 'px' | 'rem' | 'em' | '%' | null): ParsedLiteral {
  return { type: 'dimension', value, unit };
}

function colorLiteral(r: number, g: number, b: number, a = 1): ParsedLiteral {
  return { type: 'color', rgba: { r, g, b, a } };
}

// ─── narrowDimension ──────────────────────────────────────────────────────────

describe('narrowDimension', () => {
  it.each([
    // px — returned as-is
    [dim(16, 'px'), 16, 16],
    [dim(0, 'px'), 16, 0],
    [dim(24, 'px'), 16, 24],
    // unitless (null) — treated as px, returned as-is
    [dim(16, null), 16, 16],
    [dim(8, null), 20, 8],
    // rem — multiplied by baseFontSize
    [dim(1, 'rem'), 16, 16],
    [dim(1, 'rem'), 20, 20],
    [dim(0.5, 'rem'), 16, 8],
    [dim(2, 'rem'), 16, 32],
    // em — treated same as rem
    [dim(1, 'em'), 16, 16],
    [dim(0.5, 'em'), 16, 8],
    // % — divided by 100
    [dim(50, '%'), 16, 0.5],
    [dim(100, '%'), 16, 1],
    [dim(0, '%'), 16, 0],
  ] as const)('narrowDimension(%o, base=%s) → %s', (literal, base, expected) => {
    expect(narrowDimension(literal, base)).toBe(expected);
  });

  it('measures rem against DEFAULT_BASE_FONT_SIZE when there is no document', () => {
    // There is no default parameter any more — the caller has to SAY it is
    // resolving without a document. That is the whole point: the silent 16 is
    // what made the read path disagree with the write path.
    expect(narrowDimension(dim(1, 'rem'), DEFAULT_BASE_FONT_SIZE)).toBe(16);
  });

  it('throws when given a non-dimension literal', () => {
    const literal: ParsedLiteral = { type: 'boolean', value: true };
    expect(() => narrowDimension(literal, 16)).toThrow('narrowDimension');
  });

  it('throws when given a color literal', () => {
    const literal: ParsedLiteral = colorLiteral(1, 0, 0);
    expect(() => narrowDimension(literal, 16)).toThrow('narrowDimension');
  });

  it('throws when given a string literal', () => {
    const literal: ParsedLiteral = { type: 'string', value: 'hello' };
    expect(() => narrowDimension(literal, 16)).toThrow('narrowDimension');
  });
});

// ─── narrowColor ──────────────────────────────────────────────────────────────

describe('narrowColor', () => {
  it('returns rgba from a color literal', () => {
    const literal = colorLiteral(1, 0, 0);
    expect(narrowColor(literal)).toEqual({ r: 1, g: 0, b: 0, a: 1 });
  });

  it('returns rgba with alpha', () => {
    const literal = colorLiteral(0, 0.5, 1, 0.8);
    expect(narrowColor(literal)).toEqual({ r: 0, g: 0.5, b: 1, a: 0.8 });
  });

  it('throws when given a dimension literal', () => {
    expect(() => narrowColor(dim(16, 'px'))).toThrow('narrowColor');
  });

  it('throws when given a boolean literal', () => {
    const literal: ParsedLiteral = { type: 'boolean', value: false };
    expect(() => narrowColor(literal)).toThrow('narrowColor');
  });

  it('throws when given a string literal', () => {
    const literal: ParsedLiteral = { type: 'string', value: 'red' };
    expect(() => narrowColor(literal)).toThrow('narrowColor');
  });
});

// ─── narrowPaint ──────────────────────────────────────────────────────────────

describe('narrowPaint', () => {
  it('returns a solid paint wrapping the rgba', () => {
    const literal = colorLiteral(1, 0, 0);
    expect(narrowPaint(literal)).toEqual({
      type: 'solid',
      color: { r: 1, g: 0, b: 0, a: 1 },
    });
  });

  it('throws (via narrowColor) when given a non-color literal', () => {
    expect(() => narrowPaint(dim(16, 'px'))).toThrow('narrowColor');
  });
});

// ─── narrowBoolean ────────────────────────────────────────────────────────────

describe('narrowBoolean', () => {
  it('returns true for a true boolean literal', () => {
    const literal: ParsedLiteral = { type: 'boolean', value: true };
    expect(narrowBoolean(literal)).toBe(true);
  });

  it('returns false for a false boolean literal', () => {
    const literal: ParsedLiteral = { type: 'boolean', value: false };
    expect(narrowBoolean(literal)).toBe(false);
  });

  it('throws when given a dimension literal', () => {
    expect(() => narrowBoolean(dim(1, 'px'))).toThrow('narrowBoolean');
  });

  it('throws when given a string literal', () => {
    const literal: ParsedLiteral = { type: 'string', value: 'true' };
    expect(() => narrowBoolean(literal)).toThrow('narrowBoolean');
  });
});

// ─── narrowString ─────────────────────────────────────────────────────────────

describe('narrowString', () => {
  it('returns the string value from a string literal', () => {
    const literal: ParsedLiteral = { type: 'string', value: 'Inter' };
    expect(narrowString(literal)).toBe('Inter');
  });

  it('returns empty string', () => {
    const literal: ParsedLiteral = { type: 'string', value: '' };
    expect(narrowString(literal)).toBe('');
  });

  it('throws when given a boolean literal', () => {
    const literal: ParsedLiteral = { type: 'boolean', value: true };
    expect(() => narrowString(literal)).toThrow('narrowString');
  });

  it('throws when given a dimension literal', () => {
    expect(() => narrowString(dim(16, 'px'))).toThrow('narrowString');
  });
});

// ─── narrowNumber ─────────────────────────────────────────────────────────────

describe('narrowNumber', () => {
  it.each([
    // dimension px → same value
    [dim(16, 'px'), 16, 16],
    // dimension rem → scaled
    [dim(1, 'rem'), 16, 16],
    [dim(1, 'rem'), 20, 20],
    // dimension % → divided by 100
    [dim(50, '%'), 16, 0.5],
  ] as const)('dimension %o (base=%s) → %s', (literal, base, expected) => {
    expect(narrowNumber(literal, base)).toBe(expected);
  });

  it('handles fontWeight literal', () => {
    const literal: ParsedLiteral = { type: 'fontWeight', value: 700 };
    expect(narrowNumber(literal, 16)).toBe(700);
  });

  it('fontWeight ignores baseFontSize', () => {
    const literal: ParsedLiteral = { type: 'fontWeight', value: 400 };
    expect(narrowNumber(literal, 20)).toBe(400);
  });

  it('throws when given a boolean literal', () => {
    const literal: ParsedLiteral = { type: 'boolean', value: true };
    expect(() => narrowNumber(literal, 16)).toThrow('narrowNumber');
  });

  it('throws when given a color literal', () => {
    expect(() => narrowNumber(colorLiteral(1, 0, 0), 16)).toThrow('narrowNumber');
  });

  it('throws when given a string literal', () => {
    const literal: ParsedLiteral = { type: 'string', value: '16px' };
    expect(() => narrowNumber(literal, 16)).toThrow('narrowNumber');
  });
});
