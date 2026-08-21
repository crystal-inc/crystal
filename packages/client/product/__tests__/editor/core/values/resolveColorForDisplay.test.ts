/**
 * A colour swatch may only ever paint a colour the Token really produces.
 *
 * These pin the four ways resolution can fail plus the two ways it can succeed
 * indirectly (through a reference, and through a modifier), because the swatch
 * built from `value.source` got every one of them wrong: a reference read as
 * CSS is `null`, so a Token that resolves perfectly well showed nothing, and a
 * modifier was ignored so a Token showed a colour it does not paint.
 */
import { describe, expect, it } from 'vitest';
import { rgbaToHex8 } from '@repo/paint';
import type {
  PrimitiveTokenValue,
  Token,
  TokenId,
  TokenResolutionContext,
} from '@repo/engine/tokens';
import { resolveColorForDisplay } from '@/features/editor/core/values/resolve/resolveColorForDisplay';

const BASE_HEX = '#ff6d00ff';

function colorToken(name: string, value: PrimitiveTokenValue<'color'>): Token {
  return { name, type: 'color', value };
}

/** The context a resolver sees: paths to Tokens, exactly as the store hands it over. */
function context(...entries: readonly (readonly [string, Token])[]) {
  return new Map<string, Token>(entries);
}

describe('resolveColorForDisplay', () => {
  it('a literal colour resolves to itself', () => {
    const value: PrimitiveTokenValue<'color'> = {
      type: 'color',
      source: BASE_HEX,
    };

    const display = resolveColorForDisplay(value, context());

    expect(display?.kind).toBe('color');
    expect(display?.kind === 'color' && rgbaToHex8(display.rgba)).toBe(
      BASE_HEX,
    );
  });

  it('a reference resolves to the colour it points at', () => {
    const value: PrimitiveTokenValue<'color'> = {
      type: 'color',
      source: '{primitives.color.base}',
    };

    const display = resolveColorForDisplay(
      value,
      context([
        'primitives.color.base',
        colorToken('base', { type: 'color', source: BASE_HEX }),
      ]),
    );

    expect(display?.kind === 'color' && rgbaToHex8(display.rgba)).toBe(
      BASE_HEX,
    );
  });

  it("a modifier changes the answer — the swatch is the Token's own colour, not its base", () => {
    const base = context([
      'primitives.color.base',
      colorToken('base', { type: 'color', source: BASE_HEX }),
    ]);
    const lightened: PrimitiveTokenValue<'color'> = {
      type: 'color',
      source: '{primitives.color.base}',
      modifier: { type: 'lighten', value: '0.35', space: 'srgb' },
    };

    const display = resolveColorForDisplay(lightened, base);

    expect(display?.kind).toBe('color');
    expect(display?.kind === 'color' && rgbaToHex8(display.rgba)).not.toBe(
      BASE_HEX,
    );
  });

  it('a reference to nothing names the Token it could not find', () => {
    const value: PrimitiveTokenValue<'color'> = {
      type: 'color',
      source: '{palette.missing}',
    };

    const display = resolveColorForDisplay(value, context());

    expect(display).toEqual({
      kind: 'unresolved',
      reason: 'No Token named "palette.missing"',
    });
  });

  it('a reference that loops back reports the cycle rather than a colour', () => {
    const value: PrimitiveTokenValue<'color'> = {
      type: 'color',
      source: '{color.a}',
    };

    const display = resolveColorForDisplay(
      value,
      context(
        ['color.a', colorToken('a', { type: 'color', source: '{color.b}' })],
        ['color.b', colorToken('b', { type: 'color', source: '{color.a}' })],
      ),
    );

    expect(display?.kind).toBe('unresolved');
    expect(display?.kind === 'unresolved' && display.reason).toMatch(
      /^Circular reference: /,
    );
  });

  it('a path that names two Tokens reports the conflict', () => {
    // A conflict is a property of the STORE's lookup, not of any one Token, so
    // it arrives through the context interface rather than through a map.
    const conflicting: TokenResolutionContext = {
      lookup: (path) => ({
        kind: 'Conflict',
        path,
        conflictingIds: ['one', 'two'] as unknown as readonly TokenId[],
      }),
    };
    const value: PrimitiveTokenValue<'color'> = {
      type: 'color',
      source: '{color.ambiguous}',
    };

    expect(resolveColorForDisplay(value, conflicting)).toEqual({
      kind: 'unresolved',
      reason: '"color.ambiguous" names more than one Token',
    });
  });

  it('a source that is not a colour at all is refused with the resolver reason', () => {
    const value: PrimitiveTokenValue<'color'> = {
      type: 'color',
      source: 'not-a-colour',
    };

    const display = resolveColorForDisplay(value, context());

    expect(display?.kind).toBe('unresolved');
    expect(display?.kind === 'unresolved' && display.reason).toBeTruthy();
  });

  it('a reference pointing at a non-colour Token is refused, not painted', () => {
    const value: PrimitiveTokenValue<'color'> = {
      type: 'color',
      source: '{spacing.base}',
    };

    const display = resolveColorForDisplay(
      value,
      context([
        'spacing.base',
        { name: 'base', type: 'spacing', value: { type: 'spacing', source: '16' } },
      ]),
    );

    expect(display?.kind).toBe('unresolved');
  });

  it('a Token that is not a colour asks no colour question', () => {
    expect(
      resolveColorForDisplay(
        { type: 'spacing', source: '16' },
        context(),
      ),
    ).toBeNull();
  });
});
