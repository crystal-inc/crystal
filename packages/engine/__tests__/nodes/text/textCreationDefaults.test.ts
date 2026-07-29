import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEXT_CREATION_DEFAULTS,
  TEXT_CREATION_DEFAULT_FIELD_CONFIG,
  canonicalizeTextFontSize,
  canonicalizeTextFontWeight,
} from '../../../src/nodes/text/textCreationDefaults';
import { DEFAULT_TEXT_PRESET } from '../../../src/nodes/presets';

describe('text creation defaults', () => {
  it('defines the exact unit-aware baseline', () => {
    expect(DEFAULT_TEXT_CREATION_DEFAULTS).toEqual({
      fontFamily: 'Inter',
      fontWeight: 400,
      fontSize: 16,
      lineHeight: { unit: 'auto' },
      letterSpacing: { unit: 'percent', value: 0 },
      horizontalAlignment: 'left',
      verticalAlignment: 'top',
    });
  });

  it('keeps zero-percent letter spacing distinct from zero pixels', () => {
    expect(DEFAULT_TEXT_CREATION_DEFAULTS.letterSpacing).not.toEqual({
      unit: 'px',
      value: 0,
    });
  });

  it('drives the overlapping fields of the default text preset', () => {
    expect(DEFAULT_TEXT_PRESET.runs).toMatchObject({
      fontFamily: DEFAULT_TEXT_CREATION_DEFAULTS.fontFamily,
      fontWeight: DEFAULT_TEXT_CREATION_DEFAULTS.fontWeight,
      fontSize: DEFAULT_TEXT_CREATION_DEFAULTS.fontSize,
      lineHeight: DEFAULT_TEXT_CREATION_DEFAULTS.lineHeight,
      letterSpacing: DEFAULT_TEXT_CREATION_DEFAULTS.letterSpacing,
    });
    expect(DEFAULT_TEXT_PRESET.paragraph.textAlign).toBe(
      DEFAULT_TEXT_CREATION_DEFAULTS.horizontalAlignment,
    );
    expect(DEFAULT_TEXT_PRESET.container.verticalAlign).toBe(
      DEFAULT_TEXT_CREATION_DEFAULTS.verticalAlignment,
    );
  });

  it('defines exhaustive storage metadata for every creation-default field', () => {
    expect(Object.keys(TEXT_CREATION_DEFAULT_FIELD_CONFIG)).toEqual(
      Object.keys(DEFAULT_TEXT_CREATION_DEFAULTS),
    );
    expect(TEXT_CREATION_DEFAULT_FIELD_CONFIG).toEqual({
      fontFamily: { source: 'mark' },
      fontWeight: { source: 'mark' },
      fontSize: { source: 'mark' },
      lineHeight: { source: 'mark' },
      letterSpacing: { source: 'mark' },
      horizontalAlignment: { source: 'paragraph-attr' },
      verticalAlignment: { source: 'container' },
    });
  });
});

describe('canonicalizeTextFontSize', () => {
  it.each([
    { input: 16.5, expected: 16.5 },
    { input: 1, expected: 1 },
    { input: 100_000, expected: 100_000 },
    { input: 0, expected: 1 },
    { input: -40, expected: 1 },
    { input: 200_000, expected: 100_000 },
  ])('maps $input to $expected', ({ input, expected }) => {
    expect(canonicalizeTextFontSize(input)).toBe(expected);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'rejects non-finite value %s',
    (input) => {
      expect(canonicalizeTextFontSize(input)).toBeNull();
    },
  );
});

describe('canonicalizeTextFontWeight', () => {
  it.each([
    { input: 400, expected: 400 },
    { input: '400', expected: 400 },
    { input: 'Regular', expected: 400 },
    { input: 'normal', expected: 400 },
    { input: 'Bold', expected: 700 },
  ])('maps $input to $expected', ({ input, expected }) => {
    expect(canonicalizeTextFontWeight(input)).toBe(expected);
  });

  it.each(['', 'unknown', Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid weight %s',
    (input) => {
      expect(canonicalizeTextFontWeight(input)).toBeNull();
    },
  );
});
