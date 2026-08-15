/**
 * Registry-order and grouping invariants for the Tokens panel.
 *
 * The panel renders one group per CONCRETE Token type, in the engine registry's
 * order, including empty groups. These properties pin that the projection is
 * derived from the registry rather than from a hand-maintained list or from the
 * types that happen to be present in data.
 */
import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';
import { TOKEN_DOMAIN } from '@repo/engine/tokens';
import { groupTokensByRegistryType } from '@/features/variables/shared/domain/tokenTypeGroups';
import { REGISTRY_TOKEN_TYPES, tokensArb } from './_tokenTypeArbitraries';

describe('groupTokensByRegistryType', () => {
  it.prop([tokensArb()])(
    'lists exactly the registry catalog, in registry order, for any data',
    (tokens) => {
      const groups = groupTokensByRegistryType(tokens);

      expect(groups.map((group) => group.type)).toEqual([
        ...REGISTRY_TOKEN_TYPES,
      ]);
    },
  );

  it.prop([tokensArb()])('keeps empty groups visible', (tokens) => {
    const groups = groupTokensByRegistryType(tokens);

    expect(groups).toHaveLength(TOKEN_DOMAIN.types.length);
    expect(groups.every((group) => typeof group.label === 'string')).toBe(true);
  });

  it.prop([tokensArb()])(
    'partitions every Token into the group matching its concrete type',
    (tokens) => {
      const groups = groupTokensByRegistryType(tokens);

      const placed = groups.flatMap((group) =>
        group.tokens.map((token) => ({ type: group.type, token })),
      );
      expect(placed).toHaveLength(tokens.length);
      for (const { type, token } of placed) {
        expect(token.type).toBe(type);
      }
    },
  );

  it.prop([tokensArb()])('preserves each Token exactly once', (tokens) => {
    const groups = groupTokensByRegistryType(tokens);

    const paths = groups
      .flatMap((group) => group.tokens)
      .map((token) => token.path ?? token.name)
      .sort();
    const expected = tokens.map((token) => token.path ?? token.name).sort();
    expect(paths).toEqual(expected);
  });
});
