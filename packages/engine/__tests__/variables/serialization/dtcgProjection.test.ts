import { describe, expect, it } from 'vitest';
import {
  TokenPathProjectionConflictError,
  tokensToDtcgJson,
} from '../../../src/variables/serialization/dtcgProjection';
import { VariableDataValidationError } from '../../../src/variables/validation';
import type { Variable } from '../../../src/variables/types';

function token(partial: Partial<Variable> & Pick<Variable, 'type' | 'value'>): Variable {
  return { name: 'token', ...partial } as Variable;
}

const number = (source: string): Variable =>
  token({ type: 'number', value: { type: 'number', source } });

describe('tokensToDtcgJson', () => {
  it('nests dotted paths into groups and emits $value/$type per Token', () => {
    expect(
      tokensToDtcgJson({
        'space.sm': number('4'),
        'space.lg': number('16'),
      }),
    ).toEqual({
      space: {
        // `serializeVariableValue` narrows a plain numeric source to a
        // number, which is what DTCG tooling expects to read.
        lg: { $value: 16, $type: 'number' },
        sm: { $value: 4, $type: 'number' },
      },
    });
  });

  it('emits a description only when the Token carries one', () => {
    const projected = tokensToDtcgJson({
      described: token({
        type: 'number',
        value: { type: 'number', source: '1' },
        description: 'why',
      }),
      bare: number('2'),
    }) as Record<string, Record<string, unknown>>;

    expect(projected.described!.$description).toBe('why');
    expect('$description' in projected.bare!).toBe(false);
  });

  it('emits a color modifier under the vendor extension', () => {
    const projected = tokensToDtcgJson({
      brand: token({
        type: 'color',
        value: {
          type: 'color',
          source: '#336699ff',
          modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
        },
      }),
    }) as Record<string, { $extensions?: Record<string, unknown> }>;

    expect(projected.brand!.$extensions).toEqual({
      designer: { modify: { type: 'alpha', value: 0.5, space: 'srgb' } },
    });
  });

  it('refuses a path that is both a group and a Token', () => {
    expect(() =>
      tokensToDtcgJson({ 'space': number('1'), 'space.sm': number('2') }),
    ).toThrow(new TokenPathProjectionConflictError('TokenGroupConflict'));
  });

  it('refuses a malformed path segment before projecting anything', () => {
    expect(() => tokensToDtcgJson({ 'bad\uD800.path': number('1') })).toThrow(
      VariableDataValidationError,
    );
  });

  it('projects an empty Set to an empty tree', () => {
    expect(tokensToDtcgJson({})).toEqual({});
  });
});
