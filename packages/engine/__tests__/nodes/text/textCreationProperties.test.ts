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
  it('defines the exact unit-aware baseline', () => {
    expect(DEFAULT_TEXT_CREATION_PROPERTIES).toEqual({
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
    expect(DEFAULT_TEXT_CREATION_PROPERTIES.letterSpacing).not.toEqual({
      unit: 'px',
      value: 0,
    });
  });

  it('drives the overlapping fields of the default text preset', () => {
    expect(DEFAULT_TEXT_PRESET.runs).toMatchObject({
      fontFamily: DEFAULT_TEXT_CREATION_PROPERTIES.fontFamily,
      fontWeight: DEFAULT_TEXT_CREATION_PROPERTIES.fontWeight,
      fontSize: DEFAULT_TEXT_CREATION_PROPERTIES.fontSize,
      lineHeight: DEFAULT_TEXT_CREATION_PROPERTIES.lineHeight,
      letterSpacing: DEFAULT_TEXT_CREATION_PROPERTIES.letterSpacing,
    });
    expect(DEFAULT_TEXT_PRESET.paragraph.textAlign).toBe(
      DEFAULT_TEXT_CREATION_PROPERTIES.horizontalAlignment,
    );
    expect(DEFAULT_TEXT_PRESET.container.verticalAlign).toBe(
      DEFAULT_TEXT_CREATION_PROPERTIES.verticalAlignment,
    );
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

  it('parses every persisted field with canonical bounds and unit semantics', () => {
    expect(TEXT_CREATION_PROPERTY_FIELD_CONFIG.fontFamily.parse('Inter')).toBe(
      'Inter',
    );
    expect(TEXT_CREATION_PROPERTY_FIELD_CONFIG.fontWeight.parse('Bold')).toBe(
      700,
    );
    expect(TEXT_CREATION_PROPERTY_FIELD_CONFIG.fontSize.parse(0)).toBe(1);
    expect(TEXT_CREATION_PROPERTY_FIELD_CONFIG.fontSize.parse(200_000)).toBe(
      100_000,
    );
    expect(
      TEXT_CREATION_PROPERTY_FIELD_CONFIG.lineHeight.parse({
        unit: 'auto',
      }),
    ).toEqual({ unit: 'auto' });
    expect(
      TEXT_CREATION_PROPERTY_FIELD_CONFIG.lineHeight.parse({
        unit: 'px',
        value: 24,
      }),
    ).toEqual({ unit: 'px', value: 24 });
    expect(
      TEXT_CREATION_PROPERTY_FIELD_CONFIG.lineHeight.parse({
        unit: 'percent',
        value: 150,
      }),
    ).toEqual({ unit: 'percent', value: 150 });
    expect(
      TEXT_CREATION_PROPERTY_FIELD_CONFIG.letterSpacing.parse({
        unit: 'px',
        value: -2,
      }),
    ).toEqual({ unit: 'px', value: -2 });
    expect(
      TEXT_CREATION_PROPERTY_FIELD_CONFIG.letterSpacing.parse({
        unit: 'percent',
        value: 5,
      }),
    ).toEqual({ unit: 'percent', value: 5 });
    expect(
      TEXT_CREATION_PROPERTY_FIELD_CONFIG.horizontalAlignment.parse('center'),
    ).toBe('center');
    expect(
      TEXT_CREATION_PROPERTY_FIELD_CONFIG.verticalAlignment.parse('bottom'),
    ).toBe('bottom');
  });

  it.each([
    ['fontFamily', ''],
    ['fontWeight', {}],
    ['fontSize', Number.NaN],
    ['lineHeight', { unit: 'auto', extra: true }],
    ['lineHeight', { unit: 'px', value: -1 }],
    ['lineHeight', { unit: 'px', value: 24, extra: true }],
    ['lineHeight', { unit: 'percent', value: 150, extra: true }],
    ['lineHeight', { unit: 'em', value: 1 }],
    ['letterSpacing', { unit: 'auto' }],
    ['letterSpacing', { unit: 'px', value: -2, extra: true }],
    ['letterSpacing', { unit: 'percent', value: 5, extra: true }],
    ['letterSpacing', { unit: 'px', value: Number.POSITIVE_INFINITY }],
    ['horizontalAlignment', 'justify'],
    ['verticalAlignment', 'baseline'],
  ] as const)('rejects invalid %s persisted values', (field, value) => {
    const definition = TEXT_CREATION_PROPERTY_FIELD_CONFIG[field];
    expect(definition.parse(value)).toBeNull();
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
