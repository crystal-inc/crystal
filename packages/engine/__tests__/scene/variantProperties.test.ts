import { describe, expect, it } from 'vitest';
import { createTestNode } from '../../src/testing';
import {
  variantAxisId,
  type VariantAxis,
} from '../../src/scene/componentIdentity';
import { readVariantProperties } from '../../src/scene/variantProperties';

/**
 * A set keeps its variant properties and each variant its values, so the two
 * can come apart (a merge of two people's edits, one's undo). The variants
 * decide what the properties offer, and every value offered can be picked.
 */

const SIZE = variantAxisId('size');
const STATE = variantAxisId('state');

function axis(
  id: VariantAxis['id'],
  values: readonly string[],
  defaultValue = values[0]!,
): VariantAxis {
  return { id, name: id === SIZE ? 'Size' : 'State', values, defaultValue };
}

function variant(id: string, coordinates: Record<string, string>) {
  return {
    ...createTestNode('frame', { componentVariant: { coordinates } }),
    id,
  };
}

describe('readVariantProperties', () => {
  it('answers with the very axes a set has while its variants agree with them', () => {
    const axes = [axis(STATE, ['Default', 'Hover'])];

    const read = readVariantProperties(
      axes,
      [variant('a', { state: 'Default' }), variant('b', { state: 'Hover' })],
      'a',
    );

    expect(read.axes[0]).toBe(axes[0]);
    expect(read.valuesOf('b')).toEqual({ state: 'Hover' });
  });

  it('adds a value a variant has and the property does not list', () => {
    const read = readVariantProperties(
      [axis(STATE, ['Default', 'Hover'])],
      [
        variant('a', { state: 'Default' }),
        variant('b', { state: 'Pressed' }),
        variant('c', { state: 'Hover' }),
      ],
      'a',
    );

    expect(read.axes[0]!.values).toEqual(['Default', 'Hover', 'Pressed']);
  });

  it.each([
    ['twice', ['true', 'true', 'false']],
    ['as text and as a boolean', [true, 'true', false]],
  ])('offers every value once when the property lists one %s', (_, listed) => {
    const read = readVariantProperties(
      [axis(STATE, listed as string[], 'false')],
      [
        variant('a', { state: 'false' }),
        variant('b', { state: 'true' }),
        variant('c', { state: 'Mixed' }),
      ],
      'a',
    );

    expect(read.axes[0]!.values).toEqual(['true', 'false', 'Mixed']);
  });

  it('keeps the order of a property that lists booleans', () => {
    const read = readVariantProperties(
      [axis(STATE, [false, true] as never, false as never)],
      [variant('b', { state: 'true' }), variant('a', { state: 'false' })],
      'a',
    );

    expect(read.axes[0]).toMatchObject({
      values: ['false', 'true'],
      defaultValue: 'false',
    });
  });

  it.each([
    ['lists nothing', 'Default'],
    ['says no values at all', undefined],
  ])('offers what the variants have when the property %s', (_, initial) => {
    const stored = { id: STATE, name: 'State', defaultValue: initial };
    const read = readVariantProperties(
      [stored as unknown as VariantAxis],
      [variant('a', {}), variant('b', { state: 'Hover' })],
      'a',
    );

    expect(read.axes[0]).toMatchObject({
      values: ['Default', 'Hover'],
      defaultValue: 'Default',
    });
  });

  it('leaves out a value no variant has', () => {
    const read = readVariantProperties(
      [axis(STATE, ['Default', 'Hover', 'Focus'])],
      [variant('a', { state: 'Default' }), variant('b', { state: 'Focus' })],
      'a',
    );

    expect(read.axes[0]!.values).toEqual(['Default', 'Focus']);
  });

  it('gives a variant without a value the default, and drops one of a property that is gone', () => {
    const read = readVariantProperties(
      [axis(SIZE, ['Small', 'Large']), axis(STATE, ['Default'])],
      [
        variant('a', { size: 'Small', state: 'Default' }),
        variant('b', { size: 'Large', removed: 'Yes' }),
      ],
      'a',
    );

    expect(read.valuesOf('b')).toEqual({ size: 'Large', state: 'Default' });
  });

  it('defaults to what the default variant is', () => {
    const read = readVariantProperties(
      [axis(STATE, ['Default', 'Hover', 'Focus'], 'Default')],
      [
        variant('a', { state: 'Hover' }),
        variant('b', { state: 'Default' }),
        variant('c', { state: 'Focus' }),
      ],
      'c',
    );

    expect(read.axes[0]!.defaultValue).toBe('Focus');
  });

  it('keeps the axes of a set that has no variants yet', () => {
    const axes = [axis(STATE, ['Default', 'Hover'])];

    expect(readVariantProperties(axes, [], 'a').axes).toEqual(axes);
  });
});

describe('the variant an instance shows once a value is picked', () => {
  const { variantFor } = readVariantProperties(
    [axis(SIZE, ['Small', 'Large']), axis(STATE, ['Default', 'Variant 3'])],
    [
      variant('small', { size: 'Small', state: 'Default' }),
      variant('large', { size: 'Large', state: 'Default' }),
      variant('added', { size: 'Large', state: 'Variant 3' }),
    ],
    'small',
  );

  it('has the picked value, even when the one shown matches as much', () => {
    expect(variantFor('small', { axisId: STATE, value: 'Variant 3' })).toBe(
      'added',
    );
  });

  it('keeps the other properties where a variant has them', () => {
    expect(variantFor('added', { axisId: STATE, value: 'Default' })).toBe(
      'large',
    );
  });

  it('is the closest one when no variant has the picked value', () => {
    expect(variantFor('large', { axisId: STATE, value: 'Gone' })).toBe('large');
  });

  it('has a value that is only read as the default the set stores', () => {
    const read = readVariantProperties(
      [axis(STATE, ['Default', 'Hover', 'Focus'], 'Default')],
      [
        variant('focus', { state: 'Focus' }),
        variant('hover', { state: 'Hover' }),
        variant('without', {}),
      ],
      'hover',
    );

    expect(read.axes[0]!.values).toContain('Default');
    expect(read.variantFor('focus', { axisId: STATE, value: 'Default' })).toBe(
      'without',
    );
  });

  it('reads a default that is a boolean as the value it stands for', () => {
    const read = readVariantProperties(
      [
        axis(SIZE, ['S', 'L']),
        axis(STATE, [true, false] as never, false as never),
      ],
      [
        variant('one', { size: 'L', state: 'true' }),
        variant('two', { size: 'L' }),
        variant('base', { size: 'S', state: 'true' }),
      ],
      'base',
    );

    expect(read.variantFor('gone', { axisId: SIZE, value: 'L' })).toBe('two');
  });
});
