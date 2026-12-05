import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  TEXT_CREATION_PROPERTY_FIELD_CONFIG,
  TEXT_CREATION_PROPERTY_FIELDS,
  canonicalizeTextFontSize,
  canonicalizeTextFontWeight,
} from '../../../src/nodes/text/textCreationProperties';
import { DEFAULT_TEXT_PRESET } from '../../../src/nodes/presets';

describe('text creation properties', () => {
  it('uses the exact unit-aware defaults in the creation preset', () => {
    const expected = {
      fontFamily: 'Inter',
      fontWeight: 400,
      fontSize: 16,
      lineHeight: { unit: 'auto' },
      letterSpacing: { unit: 'percent', value: 0 },
      horizontalAlignment: 'left',
      verticalAlignment: 'top',
    };
    expect(DEFAULT_TEXT_CREATION_PROPERTIES).toEqual(expected);
    const { horizontalAlignment, verticalAlignment, ...runs } = expected;
    expect(DEFAULT_TEXT_PRESET.runs).toMatchObject(runs);
    expect(DEFAULT_TEXT_PRESET.paragraph.textAlign).toBe(horizontalAlignment);
    expect(DEFAULT_TEXT_PRESET.container.verticalAlign).toBe(verticalAlignment);
  });

  it('defines exhaustive storage metadata for every creation-property field', () => {
    const expectedFields = [
      'fontFamily',
      'fontWeight',
      'fontSize',
      'lineHeight',
      'letterSpacing',
      'horizontalAlignment',
      'verticalAlignment',
    ];

    expect(Object.keys(TEXT_CREATION_PROPERTY_FIELD_CONFIG)).toEqual(
      expectedFields,
    );
    expect(TEXT_CREATION_PROPERTY_FIELDS).toEqual(expectedFields);
    expect(Object.keys(DEFAULT_TEXT_CREATION_PROPERTIES)).toEqual(
      expectedFields,
    );
    expect(
      Object.fromEntries(
        Object.entries(TEXT_CREATION_PROPERTY_FIELD_CONFIG).map(
          ([key, definition]) => [key, definition.source],
        ),
      ),
    ).toEqual({
      fontFamily: 'mark',
      fontWeight: 'mark',
      fontSize: 'mark',
      lineHeight: 'mark',
      letterSpacing: 'mark',
      horizontalAlignment: 'paragraph-attr',
      verticalAlignment: 'container',
    });
  });

  it('validates persisted font and alignment fields independently of the editor controls', () => {
    const {
      fontFamily,
      fontWeight,
      fontSize,
      horizontalAlignment,
      verticalAlignment,
    } = TEXT_CREATION_PROPERTY_FIELD_CONFIG;
    expect(fontFamily.parse('Inter')).toBe('Inter');
    expect(fontFamily.parse('')).toBeNull();
    expect(fontWeight.parse('Bold')).toBe(700);
    expect(fontWeight.parse({})).toBeNull();
    expect(fontSize.parse(0)).toBeNull();
    expect(fontSize.parse(200_000)).toBeNull();
    expect(fontSize.parse(Number.NaN)).toBeNull();
    expect(horizontalAlignment.parse('center')).toBe('center');
    expect(horizontalAlignment.parse('justify')).toBeNull();
    expect(verticalAlignment.parse('bottom')).toBe('bottom');
    expect(verticalAlignment.parse('baseline')).toBeNull();
  });

  it('accepts only exact stored line-height shapes with supported units and nonnegative values', () => {
    const { parse } = TEXT_CREATION_PROPERTY_FIELD_CONFIG.lineHeight;
    expect(parse({ unit: 'auto' })).toEqual({ unit: 'auto' });
    expect(parse({ unit: 'px', value: 24 })).toEqual({ unit: 'px', value: 24 });
    expect(parse({ unit: 'percent', value: 150 })).toEqual({
      unit: 'percent',
      value: 150,
    });
    expect(parse({ unit: 'auto', extra: true })).toBeNull();
    expect(parse({ unit: 'px', value: -1 })).toBeNull();
    expect(parse({ unit: 'px', value: 24, extra: true })).toBeNull();
    expect(parse({ unit: 'percent', value: 150, extra: true })).toBeNull();
    expect(parse({ unit: 'em', value: 1 })).toBeNull();
  });

  it('accepts signed letter spacing while rejecting unsupported units, extra fields and non-finite values', () => {
    const { parse } = TEXT_CREATION_PROPERTY_FIELD_CONFIG.letterSpacing;
    expect(parse({ unit: 'px', value: -2 })).toEqual({ unit: 'px', value: -2 });
    expect(parse({ unit: 'percent', value: 5 })).toEqual({
      unit: 'percent',
      value: 5,
    });
    expect(parse({ unit: 'auto' })).toBeNull();
    expect(parse({ unit: 'px', value: -2, extra: true })).toBeNull();
    expect(parse({ unit: 'percent', value: 5, extra: true })).toBeNull();
    expect(parse({ unit: 'px', value: Number.POSITIVE_INFINITY })).toBeNull();
  });

  it('compares semantic unit values structurally', () => {
    expect(
      TEXT_CREATION_PROPERTY_FIELD_CONFIG.lineHeight.equals(
        { unit: 'percent', value: 150 },
        { unit: 'percent', value: 150 },
      ),
    ).toBe(true);
    expect(
      TEXT_CREATION_PROPERTY_FIELD_CONFIG.lineHeight.equals(
        { unit: 'percent', value: 150 },
        { unit: 'px', value: 150 },
      ),
    ).toBe(false);
  });
});

describe('canonicalizeTextFontSize', () => {
  it('keeps in-range and boundary sizes while clamping user input outside the bounds', () => {
    expect(canonicalizeTextFontSize(16.5)).toBe(16.5);
    expect(canonicalizeTextFontSize(1)).toBe(1);
    expect(canonicalizeTextFontSize(100_000)).toBe(100_000);
    expect(canonicalizeTextFontSize(0)).toBe(1);
    expect(canonicalizeTextFontSize(-40)).toBe(1);
    expect(canonicalizeTextFontSize(200_000)).toBe(100_000);
  });

  it('rejects non-finite sizes', () => {
    expect(canonicalizeTextFontSize(Number.NaN)).toBeNull();
    expect(canonicalizeTextFontSize(Number.POSITIVE_INFINITY)).toBeNull();
    expect(canonicalizeTextFontSize(Number.NEGATIVE_INFINITY)).toBeNull();
  });
});

describe('canonicalizeTextFontWeight', () => {
  it('accepts numbers, numeric strings and weight keywords as CSS weights', () => {
    expect(canonicalizeTextFontWeight(400)).toBe(400);
    expect(canonicalizeTextFontWeight('400')).toBe(400);
    expect(canonicalizeTextFontWeight('Regular')).toBe(400);
    expect(canonicalizeTextFontWeight('normal')).toBe(400);
  });

  it('rejects empty or unknown weight names and non-finite numbers', () => {
    expect(canonicalizeTextFontWeight('')).toBeNull();
    expect(canonicalizeTextFontWeight('unknown')).toBeNull();
    expect(canonicalizeTextFontWeight(Number.NaN)).toBeNull();
    expect(canonicalizeTextFontWeight(Number.POSITIVE_INFINITY)).toBeNull();
  });
});
