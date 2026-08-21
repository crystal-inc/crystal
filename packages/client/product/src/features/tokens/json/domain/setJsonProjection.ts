import {
  TokenPathProjectionConflictError,
  tokensToDtcgJson,
  type MaterializedTokenSet,
  type Token,
} from '@repo/engine/tokens';

/** Indentation of the rendered document — a value a user may copy out. */
const JSON_INDENT = 2;

/**
 * Either the DTCG document a Token Set describes, or the reason it has none.
 *
 * The projection is total over Sets the store accepts, but NOT over the DTCG
 * tree: dotted paths are how the product groups Tokens, and nothing stops a Set
 * from holding `color.brand` beside `color.brand.hover`, which DTCG cannot
 * express because `brand` would be a token and a group at once.
 *
 * That is a real authoring state, so it is REPORTED — naming both paths, so the
 * user can go fix one — rather than rendering a partial tree they might copy out
 * as a complete export. Dropping a Token from an export silently is the worse
 * failure of the two, and it is the one this shape rules out.
 */
export type TokenSetJsonProjection =
  | { readonly kind: 'empty' }
  | { readonly kind: 'json'; readonly text: string }
  | {
      readonly kind: 'conflict';
      readonly path: string;
      readonly conflictingPath: string;
    };

/**
 * Project one Set onto its DTCG document.
 *
 * The Set stores Tokens by id; DTCG nests them by PATH. Re-keying is where a
 * same-path pair would collapse, so it reports rather than dropping one
 * silently — the store refuses such a pair on write, but it models a name
 * conflict as a live lookup result, so a merge can still produce one.
 */
export function projectTokenSetToDtcgJson(
  set: MaterializedTokenSet | undefined,
): TokenSetJsonProjection {
  if (!set) return { kind: 'empty' };

  const byPath: Record<string, Token> = Object.create(null);
  for (const token of set.tokens.values()) {
    if (Object.prototype.hasOwnProperty.call(byPath, token.path)) {
      return {
        kind: 'conflict',
        path: token.path,
        conflictingPath: token.path,
      };
    }
    byPath[token.path] = token;
  }

  try {
    return {
      kind: 'json',
      text: JSON.stringify(tokensToDtcgJson(byPath), null, JSON_INDENT),
    };
  } catch (error) {
    if (error instanceof TokenPathProjectionConflictError) {
      return {
        kind: 'conflict',
        path: error.path,
        conflictingPath: error.conflictingPath,
      };
    }
    throw error;
  }
}
