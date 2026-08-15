import { fc } from '@fast-check/vitest';
import { TOKEN_DOMAIN } from '@repo/engine/tokens';
import type { TokenType } from '@repo/engine/tokens';
import { getDefaultVariableValue, type Variable } from '@repo/engine/variables';

/** Every concrete Token type the engine registry declares, in registry order. */
export const REGISTRY_TOKEN_TYPES: readonly TokenType[] = TOKEN_DOMAIN.types.map(
  (summary) => summary.type,
);

/** One concrete registry type. */
export const tokenTypeArb = (): fc.Arbitrary<TokenType> =>
  fc.constantFrom(...REGISTRY_TOKEN_TYPES);

/** A dotted Token path built from safe segments, e.g. `a.b.c`. */
export const tokenPathArb = (): fc.Arbitrary<string> =>
  fc
    .array(
      fc.stringMatching(/^[a-z][a-z0-9]{0,5}$/),
      { minLength: 1, maxLength: 3 },
    )
    .map((segments) => segments.join('.'));

/**
 * A Token carrying a registry type and a default value for that type, so the
 * grouping properties exercise real stored records rather than casts.
 */
export const tokenArb = (): fc.Arbitrary<Variable> =>
  fc.record({ type: tokenTypeArb(), path: tokenPathArb() }).map(
    ({ type, path }) =>
      ({
        name: path,
        path,
        type,
        value: getDefaultVariableValue(type),
      }) as Variable,
  );

/** A list of Tokens with unique paths — the shape a single Set holds. */
export const tokensArb = (): fc.Arbitrary<readonly Variable[]> =>
  fc
    .array(tokenArb(), { maxLength: 24 })
    .map((tokens) => {
      const seen = new Set<string>();
      return tokens.filter((token) => {
        const path = token.path ?? token.name;
        if (seen.has(path)) return false;
        seen.add(path);
        return true;
      });
    });

/** Token Set names, some of them slash-nested, in an arbitrary cascade order. */
export const setNamesArb = (): fc.Arbitrary<readonly string[]> =>
  fc
    .array(
      fc
        .array(fc.stringMatching(/^[a-z][a-z0-9]{0,5}$/), {
          minLength: 1,
          maxLength: 3,
        })
        .map((segments) => segments.join('/')),
      { maxLength: 12 },
    )
    .map((names) => [...new Set(names)]);
