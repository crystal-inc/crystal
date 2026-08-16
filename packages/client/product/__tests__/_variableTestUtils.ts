import {
  createTokenId,
  type Token,
  type TokenId,
  type TokenSet,
  type TokenStore,
} from '@repo/engine/variables';

export function setTestToken(
  store: TokenStore,
  setId: string,
  path: string,
  token: Token,
): TokenId {
  const located = store.getTokenAtPath(setId, path);
  if (located.kind === 'TokenNameConflict') throw new Error(located.kind);
  const tokenId =
    token.id ?? (located.kind === 'Found' ? located.tokenId : createTokenId());
  const result = store.setToken(setId, tokenId, {
    ...token,
    id: tokenId,
    setId,
    path,
    name: path,
  });
  if (!result.ok) throw new Error(result.reason);
  return tokenId;
}

export function getTestToken(
  store: TokenStore,
  setId: string,
  path: string,
): Token | undefined {
  const located = store.getTokenAtPath(setId, path);
  return located.kind === 'Found' ? store.getToken(located.tokenId) : undefined;
}

export function addTestSet(store: TokenStore, set: TokenSet): void {
  const tokens: Record<string, Token> = {};
  for (const [inputPath, token] of Object.entries(set.tokens)) {
    const path = token.path ?? inputPath;
    const tokenId = token.id ?? createTokenId();
    tokens[tokenId] = {
      ...token,
      id: tokenId,
      setId: set.id,
      path,
      name: path,
    };
  }
  store.addSet({ ...set, tokens });
}
