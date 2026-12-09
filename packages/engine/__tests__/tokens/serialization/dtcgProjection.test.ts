import { describe, expect, it } from 'vitest';
import {
  TokenPathProjectionConflictError,
  tokensToDtcgJson,
} from '../../../src/tokens/serialization/dtcgProjection';
import { TokenDataValidationError } from '../../../src/tokens/validation';
import type { Token } from '../../../src/tokens/types';

function token(partial: Partial<Token> & Pick<Token, 'type' | 'value'>): Token {
  return { name: 'token', ...partial } as Token;
}

const number = (source: string): Token =>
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
        // `serializeTokenValue` narrows a plain numeric source to a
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

  it('refuses a path that is both a group and a Token, naming both paths', () => {
    // Entries are sorted before projection, so `space` is placed first and
    // `space.sm` is the path that finds the collision.
    expect(() =>
      tokensToDtcgJson({ space: number('1'), 'space.sm': number('2') }),
    ).toThrow(
      new TokenPathProjectionConflictError(
        'TokenGroupConflict',
        'space.sm',
        'space',
      ),
    );
  });

  it('names both paths when the Token is authored after its own group', () => {
    // The mirror case: `a.b` is placed first, then `a` finds children below it.
    // A surface has to name the pair either way round to be actionable.
    let thrown: unknown;
    try {
      tokensToDtcgJson({ 'a.b': number('1'), a: number('2') });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(TokenPathProjectionConflictError);
    const conflict = thrown as TokenPathProjectionConflictError;
    expect(conflict.kind).toBe('TokenGroupConflict');
    expect([conflict.path, conflict.conflictingPath].sort()).toEqual([
      'a',
      'a.b',
    ]);
  });

  it('refuses a malformed path segment before projecting anything', () => {
    expect(() => tokensToDtcgJson({ 'bad\uD800.path': number('1') })).toThrow(
      TokenDataValidationError,
    );
  });

  it('projects an empty Set to an empty tree', () => {
    expect(tokensToDtcgJson({})).toEqual({});
  });
});
