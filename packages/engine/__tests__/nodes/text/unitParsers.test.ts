import { describe, it, expect } from 'vitest';
import {
  parseLineHeight,
  formatLineHeight,
  parseLetterSpacing,
  formatLetterSpacing,
} from '../../../src/nodes/text/unitParsers';

describe('parseLineHeight', () => {
  it('parses empty / whitespace as auto', () => {
    expect(parseLineHeight('')).toEqual({ unit: 'auto' });
    expect(parseLineHeight('   ')).toEqual({ unit: 'auto' });
  });

  it('parses "auto" in any case', () => {
    expect(parseLineHeight('auto')).toEqual({ unit: 'auto' });
    expect(parseLineHeight('Auto')).toEqual({ unit: 'auto' });
    expect(parseLineHeight('AUTO')).toEqual({ unit: 'auto' });
    expect(parseLineHeight('  Auto  ')).toEqual({ unit: 'auto' });
  });

  it('parses plain numbers as px', () => {
    expect(parseLineHeight('16')).toEqual({ unit: 'px', value: 16 });
    expect(parseLineHeight('16.5')).toEqual({ unit: 'px', value: 16.5 });
    expect(parseLineHeight('  20  ')).toEqual({ unit: 'px', value: 20 });
    expect(parseLineHeight('0')).toEqual({ unit: 'px', value: 0 });
  });

  it('parses percentages', () => {
    expect(parseLineHeight('150%')).toEqual({ unit: 'percent', value: 150 });
    expect(parseLineHeight('50%')).toEqual({ unit: 'percent', value: 50 });
    expect(parseLineHeight('0%')).toEqual({ unit: 'percent', value: 0 });
  });

  it('returns null for negative values', () => {
    expect(parseLineHeight('-1')).toBeNull();
    expect(parseLineHeight('-10%')).toBeNull();
  });

  it('returns null for malformed input', () => {
    expect(parseLineHeight('abc')).toBeNull();
    expect(parseLineHeight('16px')).toBeNull(); // engine stores px implicitly — no suffix accepted
    expect(parseLineHeight('50%%')).toBeNull();
    expect(parseLineHeight('%')).toBeNull();
  });
});

describe('formatLineHeight', () => {
  it('formats auto', () => {
    expect(formatLineHeight({ unit: 'auto' })).toBe('Auto');
  });

  it('formats px without suffix', () => {
    expect(formatLineHeight({ unit: 'px', value: 16 })).toBe('16');
    expect(formatLineHeight({ unit: 'px', value: 16.5 })).toBe('16.5');
  });

  it('formats percent with % suffix', () => {
    expect(formatLineHeight({ unit: 'percent', value: 150 })).toBe('150%');
  });
});

describe('parseLineHeight / formatLineHeight round-trips', () => {
  it('px round-trip', () => {
    const v = parseLineHeight('24');
    expect(v).not.toBeNull();
    expect(formatLineHeight(v!)).toBe('24');
  });

  it('percent round-trip', () => {
    const v = parseLineHeight('150%');
    expect(v).not.toBeNull();
    expect(formatLineHeight(v!)).toBe('150%');
  });

  it('auto round-trip is canonicalized to "Auto"', () => {
    const v = parseLineHeight('auto');
    expect(v).not.toBeNull();
    expect(formatLineHeight(v!)).toBe('Auto');
  });
});

describe('parseLetterSpacing', () => {
  it('empty parses to 0 px', () => {
    expect(parseLetterSpacing('')).toEqual({ unit: 'px', value: 0 });
    expect(parseLetterSpacing('  ')).toEqual({ unit: 'px', value: 0 });
  });

  it('parses plain numbers as px (incl. negative)', () => {
    expect(parseLetterSpacing('12')).toEqual({ unit: 'px', value: 12 });
    expect(parseLetterSpacing('-2')).toEqual({ unit: 'px', value: -2 });
    expect(parseLetterSpacing('0.5')).toEqual({ unit: 'px', value: 0.5 });
  });

  it('parses percentages (incl. negative)', () => {
    expect(parseLetterSpacing('10%')).toEqual({ unit: 'percent', value: 10 });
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
  it('formats px without suffix', () => {
    expect(formatLetterSpacing({ unit: 'px', value: 12 })).toBe('12');
    expect(formatLetterSpacing({ unit: 'px', value: -2 })).toBe('-2');
  });

  it('formats percent with % suffix', () => {
    expect(formatLetterSpacing({ unit: 'percent', value: 10 })).toBe('10%');
    expect(formatLetterSpacing({ unit: 'percent', value: -5 })).toBe('-5%');
  });
});

describe('parseLetterSpacing / formatLetterSpacing round-trips', () => {
  it('px round-trip', () => {
    const v = parseLetterSpacing('12');
    expect(v).not.toBeNull();
    expect(formatLetterSpacing(v!)).toBe('12');
  });

  it('percent round-trip', () => {
    const v = parseLetterSpacing('10%');
    expect(v).not.toBeNull();
    expect(formatLetterSpacing(v!)).toBe('10%');
  });

  it('negative px round-trip', () => {
    const v = parseLetterSpacing('-3');
    expect(v).not.toBeNull();
    expect(formatLetterSpacing(v!)).toBe('-3');
  });
});
