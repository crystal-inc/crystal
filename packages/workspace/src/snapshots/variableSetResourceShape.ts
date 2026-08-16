import type {
  MaterializedTokenSet,
  Token,
  TokenId,
  TokenSet,
} from "@repo/engine/variables";

/**
 * Two shapes describe the same token set:
 *
 * - the **portable** one a native resource bundle carries — keyed by PATH,
 *   with no identity fields, because identity is workspace-local and must not
 *   enter a content hash;
 * - the **canonical** one the store holds — keyed by `TokenId`, each record
 *   carrying its own `id` / `setId` / `path`.
 *
 * Both directions live here so hydration and the frozen-resource check can
 * never disagree about the mapping: whatever `identityKeyedTokenSet` writes
 * in must hash the same after `resourceTokensFromSet` reads it back out.
 */

/**
 * Project a materialized set back to the portable, path-keyed record a
 * resource bundle hashes. Identity fields are dropped, not renamed — the wire
 * shape has no place for them.
 */
export function resourceTokensFromSet(
  set: MaterializedTokenSet,
): Record<string, Token> {
  const tokens: Record<string, Token> = {};
  for (const token of set.tokens.values()) {
    const {
      id: _id,
      setId: _setId,
      path,
      ...portable
    } = token;
    tokens[path] = portable;
  }
  return tokens;
}

/** The whole portable set — what `hashNativeSceneResourceEntry` is fed. */
export function resourceShapeFromTokenSet(set: MaterializedTokenSet): {
  id: string;
  name: string;
  tokens: Record<string, Token>;
} {
  return {
    id: set.id,
    name: set.name,
    tokens: resourceTokensFromSet(set),
  };
}

/**
 * Build a store-ready set from the portable, path-keyed record. `tokenIds`
 * must hold one caller-allocated id per entry, in `Object.entries` order.
 */
export function identityKeyedTokenSet(
  setId: string,
  name: string,
  tokensByPath: Readonly<Record<string, Token>>,
  tokenIds: readonly TokenId[],
): TokenSet {
  const entries = Object.entries(tokensByPath);
  if (entries.length !== tokenIds.length) {
    throw new Error(
      `Token set "${setId}" needs ${entries.length} identities, got ${tokenIds.length}`,
    );
  }
  return {
    id: setId,
    name,
    tokens: Object.fromEntries(
      entries.map(([path, token], position) => {
        const tokenId = tokenIds[position]!;
        return [tokenId, { ...token, id: tokenId, setId, path }];
      }),
    ),
  };
}
