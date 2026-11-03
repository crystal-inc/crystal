import { describe, expect, it } from 'vitest';
import {
  colorTokenValue,
  createTokenTypeForTarget,
  numberTokenValue,
  effectTokenValue,
  strokeTokenValue,
  taggedLengthTokenValue,
  typographyTokenValue,
} from '@/features/editor/core/values/binding';
import { MIXED } from '@/features/editor/core/utils/mixed';

const RED = { r: 1, g: 0, b: 0, a: 1 };

describe('createTokenTypeForTarget', () => {
  it("prefers the field's own Token type", () => {
    expect(
      createTokenTypeForTarget({ kind: 'transform', field: 'width' }),
    ).toBe('sizing');
    expect(
      createTokenTypeForTarget({ kind: 'cornerRadius', field: 'all' }),
    ).toBe('borderRadius');
    expect(
      createTokenTypeForTarget({ kind: 'fill', fillKey: 'f', field: 'paint' }),
    ).toBe('color');
  });
});

describe('numberTokenValue', () => {
  it('writes the number as authored, keeping a percent field a percent', () => {
    expect(numberTokenValue('sizing', 257)).toEqual({
      type: 'sizing',
      source: '257',
    });
    expect(numberTokenValue('dimension', 1.5)).toEqual({
      type: 'dimension',
      source: '1.5',
    });
    expect(numberTokenValue('opacity', 40, '%')).toEqual({
      type: 'opacity',
      source: '40%',
    });
  });
});

describe('colorTokenValue', () => {
  it('uses six digits for an opaque colour and eight for a translucent one', () => {
    expect(colorTokenValue({ type: 'solid', color: RED })).toEqual({
      type: 'color',
      source: '#ff0000',
    });
    expect(
      colorTokenValue({ type: 'solid', color: { ...RED, a: 0.5 } })?.source,
    ).toMatch(/^#ff0000[0-9a-f]{2}$/);
  });

  it('offers nothing for a paint that is not one colour', () => {
    expect(
      colorTokenValue({
        type: 'linear-gradient',
        angle: 0,
        stops: [
          { id: 's0', position: 0, color: RED },
          { id: 's1', position: 1, color: RED },
        ],
      }),
    ).toBeNull();
  });
});

describe('taggedLengthTokenValue', () => {
  it('keeps the unit a text mark carries, and offers nothing for auto or mixed', () => {
    expect(
      taggedLengthTokenValue('dimension', { unit: 'px', value: 24 }),
    ).toEqual({
      type: 'dimension',
      source: '24',
    });
    expect(
      taggedLengthTokenValue('dimension', { unit: 'percent', value: 120 }),
    ).toEqual({
      type: 'dimension',
      source: '120%',
    });
    expect(taggedLengthTokenValue('dimension', { unit: 'auto' })).toBeNull();
    expect(taggedLengthTokenValue('dimension', MIXED)).toBeNull();
    expect(taggedLengthTokenValue(null, { unit: 'px', value: 24 })).toBeNull();
  });
});

describe('typographyTokenValue', () => {
  it('builds the style from the text fields', () => {
    expect(
      typographyTokenValue({
        fontFamily: 'Inter',
        fontSize: 32,
        fontWeight: 700,
        lineHeight: { unit: 'px', value: 40 },
        letterSpacing: { unit: 'percent', value: -2 },
      }),
    ).toEqual({
      type: 'typography',
      parts: {
        fontFamily: 'Inter',
        fontSize: '32',
        fontWeight: '700',
        lineHeight: '40',
        letterSpacing: '-2%',
      },
    });
  });

  it('omits mixed parts and an auto line height', () => {
    expect(
      typographyTokenValue({
        fontFamily: MIXED,
        fontSize: 16,
        fontWeight: MIXED,
        lineHeight: { unit: 'auto' },
        letterSpacing: { unit: 'px', value: 0 },
      }),
    ).toEqual({
      type: 'typography',
      parts: { fontSize: '16', letterSpacing: '0' },
    });
  });
});

describe('effectTokenValue', () => {
  it.each(['dropShadow', 'innerShadow'] as const)('captures one %s', (type) => {
    expect(
      effectTokenValue({
        type,
        visible: true,
        radius: 8,
        color: { r: 0, g: 0, b: 0, a: 0.25 },
        offset: { x: 0, y: 4 },
        spread: 0,
      }),
    ).toMatchObject({
      type: 'effect',
      parts: {
        type,
        x: '0',
        y: '4',
        radius: '8',
        spread: '0',
        color: '#00000040',
      },
    });
  });
  it.each(['blur', 'backgroundBlur'] as const)(
    'captures %s without shadow fields',
    (type) => {
      expect(effectTokenValue({ type, visible: true, radius: 4 })).toEqual({
        type: 'effect',
        parts: { type, radius: '4' },
      });
    },
  );
});

describe('strokeTokenValue', () => {
  it('writes colour, width and line style, and refuses a non-solid paint', () => {
    expect(
      strokeTokenValue({
        paint: { type: 'solid', color: RED },
        width: 2,
        style: 'dashed',
      }),
    ).toEqual({
      type: 'stroke',
      parts: { color: '#ff0000ff', width: '2', style: 'dashed' },
    });
    expect(
      strokeTokenValue({
        paint: { type: 'image', imageHash: 'h', scaleMode: 'fill' },
        width: 2,
        style: 'solid',
      }),
    ).toBeNull();
  });
});
