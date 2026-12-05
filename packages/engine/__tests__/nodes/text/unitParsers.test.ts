import { describe, it, expect } from 'vitest';
import {
  parseLineHeight,
  formatLineHeight,
  parseLetterSpacing,
  formatLetterSpacing,
} from '../../../src/nodes/text/unitParsers';

describe('parseLineHeight', () => {
  it('parses empty, whitespace and case-insensitive auto inputs as auto', () => {
    for (const input of ['', '   ', 'Auto', 'AUTO', '  Auto  ']) {
      expect(parseLineHeight(input), input).toEqual({ unit: 'auto' });
    }
  });

  it('parses whole, fractional, padded and zero px and percent values', () => {
    expect(parseLineHeight('16')).toEqual({ unit: 'px', value: 16 });
    expect(parseLineHeight('16.5')).toEqual({ unit: 'px', value: 16.5 });
    expect(parseLineHeight('  20  ')).toEqual({ unit: 'px', value: 20 });
    expect(parseLineHeight('0')).toEqual({ unit: 'px', value: 0 });
    expect(parseLineHeight('50%')).toEqual({ unit: 'percent', value: 50 });
    expect(parseLineHeight('0%')).toEqual({ unit: 'percent', value: 0 });
  });

  it('rejects negative values and malformed px and percent inputs', () => {
    expect(parseLineHeight('-1')).toBeNull();
    expect(parseLineHeight('-10%')).toBeNull();
    expect(parseLineHeight('abc')).toBeNull();
    expect(parseLineHeight('16px')).toBeNull(); // engine stores px implicitly — no suffix accepted
    expect(parseLineHeight('50%%')).toBeNull();
    expect(parseLineHeight('%')).toBeNull();
  });
});

describe('formatLineHeight', () => {
  it('formats px without suffix', () => {
    expect(formatLineHeight({ unit: 'px', value: 16 })).toBe('16');
    expect(formatLineHeight({ unit: 'px', value: 16.5 })).toBe('16.5');
  });
});

describe('parseLineHeight / formatLineHeight round-trips', () => {
  it('px round-trip', () => {
    const v = parseLineHeight('24');
    expect(v).toEqual({ unit: 'px', value: 24 });
    expect(formatLineHeight(v!)).toBe('24');
  });

  it('percent round-trip', () => {
    const v = parseLineHeight('150%');
    expect(v).toEqual({ unit: 'percent', value: 150 });
    expect(formatLineHeight(v!)).toBe('150%');
  });

  it('auto round-trip is canonicalized to "Auto"', () => {
    const v = parseLineHeight('auto');
    expect(v).toEqual({ unit: 'auto' });
    expect(formatLineHeight(v!)).toBe('Auto');
  });
});

describe('parseLetterSpacing', () => {
  it('parses implicit zero and signed or fractional px and percent values', () => {
    expect(parseLetterSpacing('')).toEqual({ unit: 'px', value: 0 });
    expect(parseLetterSpacing('  ')).toEqual({ unit: 'px', value: 0 });
    expect(parseLetterSpacing('-2')).toEqual({ unit: 'px', value: -2 });
    expect(parseLetterSpacing('0.5')).toEqual({ unit: 'px', value: 0.5 });
    expect(parseLetterSpacing('-5%')).toEqual({ unit: 'percent', value: -5 });
  });

  it('returns null for malformed input', () => {
    expect(parseLetterSpacing('abc')).toBeNull();
    expect(parseLetterSpacing('5px')).toBeNull();
    expect(parseLetterSpacing('50%%')).toBeNull();
    expect(parseLetterSpacing('%')).toBeNull();
  });
});

describe('formatLetterSpacing', () => {
  it('formats negative px without suffix and negative percent with it', () => {
    expect(formatLetterSpacing({ unit: 'px', value: -2 })).toBe('-2');
    expect(formatLetterSpacing({ unit: 'percent', value: -5 })).toBe('-5%');
  });
});

describe('parseLetterSpacing / formatLetterSpacing round-trips', () => {
  it('px round-trip', () => {
    const v = parseLetterSpacing('12');
    expect(v).toEqual({ unit: 'px', value: 12 });
    expect(formatLetterSpacing(v!)).toBe('12');
  });

  it('percent round-trip', () => {
    const v = parseLetterSpacing('10%');
    expect(v).toEqual({ unit: 'percent', value: 10 });
    expect(formatLetterSpacing(v!)).toBe('10%');
  });

  it('negative px round-trip', () => {
    const v = parseLetterSpacing('-3');
    expect(v).toEqual({ unit: 'px', value: -3 });
    expect(formatLetterSpacing(v!)).toBe('-3');
  });
});
