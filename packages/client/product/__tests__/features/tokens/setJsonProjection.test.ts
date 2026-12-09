/**
 * The Set → DTCG projection, as a value.
 *
 * The contract is that the projection is TOTAL over the Token paths a user is
 * allowed to author. Dotted paths are the product's grouping feature, and
 * nothing stops a Set from holding both `color.brand` and `color.brand.hover` —
 * but DTCG's nested tree cannot represent that pair, because `brand` would have
 * to be a token and a group at once.
 *
 * `tokensToDtcgJson` rejects such a Set, by design. What this function must not
 * do is let that rejection escape as a throw: its caller builds the projection
 * inside a `useMemo`, so an unguarded throw takes out the whole surface rather
 * than the one Set the user opened.
 */
import { describe, expect, it } from 'vitest';
import type {
  MaterializedToken,
  MaterializedTokenSet,
  TokenId,
} from '@repo/engine/tokens';
import { projectTokenSetToDtcgJson } from '@/features/tokens/json/domain/setJsonProjection';

const SET_ID = 'core';

function colorToken(path: string, id = `token-${path}`): MaterializedToken {
  return {
    id: id as TokenId,
    setId: SET_ID,
    path,
    name: path,
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  } as MaterializedToken;
}

function set(...tokens: readonly MaterializedToken[]): MaterializedTokenSet {
  return {
    id: SET_ID,
    name: 'Core',
    tokens: new Map(tokens.map((token) => [token.id, token])),
  };
}

describe('projectTokenSetToDtcgJson', () => {
  it('reports an absent Set rather than an empty document', () => {
    expect(projectTokenSetToDtcgJson(undefined)).toEqual({ kind: 'empty' });
  });

  it('nests Tokens by path into the DTCG tree', () => {
    const projection = projectTokenSetToDtcgJson(
      set(colorToken('color.brand'), colorToken('color.accent')),
    );

    expect(projection.kind).toBe('json');
    expect(
      JSON.parse(projection.kind === 'json' ? projection.text : ''),
    ).toEqual({
      color: {
        accent: { $value: '#ff0000', $type: 'color' },
        brand: { $value: '#ff0000', $type: 'color' },
      },
    });
  });

  it('keys the tree by Token path, not by Token id', () => {
    const projection = projectTokenSetToDtcgJson(
      set(colorToken('spacing.small')),
    );

    expect(
      Object.keys(
        JSON.parse(projection.kind === 'json' ? projection.text : ''),
      ),
    ).toEqual(['spacing']);
  });

  /**
   * The whole reason this returns a value: a prefix pair is a legal authoring
   * state that DTCG cannot express, and rendering the half that fits would give
   * the user an incomplete export they could copy out believing it complete.
   */
  it('names both paths when one is a strict prefix of another', () => {
    const projection = projectTokenSetToDtcgJson(
      set(colorToken('color.brand'), colorToken('color.brand.hover')),
    );

    expect(projection).toEqual({
      kind: 'conflict',
      path: 'color.brand.hover',
      conflictingPath: 'color.brand',
    });
  });

  /**
   * The store refuses a same-path pair on write, but it models a name conflict
   * as a live LOOKUP result — so a merge can still produce one, and the re-key
   * from ids to paths is where it would silently drop a Token.
   */
  it('reports two Tokens claiming one path instead of dropping one', () => {
    const projection = projectTokenSetToDtcgJson(
      set(
        colorToken('color.brand', 'token-a'),
        colorToken('color.brand', 'token-b'),
      ),
    );

    expect(projection).toEqual({
      kind: 'conflict',
      path: 'color.brand',
      conflictingPath: 'color.brand',
    });
  });
});
