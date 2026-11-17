import { serializeTokenStore, type TokenStore } from '@repo/engine/tokens';
import type { CrystalThemeGroup, CrystalToken, CrystalTokenSet } from '../model/types';

// Runtime identity stays with the workspace projection. Crystal text continues to
// address tokens by set and path and never serializes this symbol.
const tokenId = Symbol('crystal-token-id');

export function projectedCrystalTokenId(token: CrystalToken): string | undefined {
  return tokenId in token && typeof token[tokenId] === 'string' ? token[tokenId] : undefined;
}

function withProjectedTokenId(token: CrystalToken, id: string): CrystalToken {
  return Object.defineProperty(token, tokenId, { value: id });
}

type AgentTokenSetProjection = CrystalTokenSet & { readonly tokenIds?: readonly (string | null)[] };

/** Carry runtime identities over the existing agent snapshot, outside token content. */
export function encodeAgentTokenSets(sets: readonly CrystalTokenSet[]) {
  return sets.map((set) => {
    const tokenIds = set.tokens.map((token) => projectedCrystalTokenId(token) ?? null);
    return { ...set, ...(tokenIds.some((id) => id !== null) && { tokenIds }) };
  });
}

export function decodeAgentTokenSets(sets: readonly AgentTokenSetProjection[]): CrystalTokenSet[] {
  return sets.map(({ tokenIds, ...set }) => {
    if (!Array.isArray(tokenIds) || tokenIds.length !== set.tokens.length) return set;
    const tokens = set.tokens.map((token, index) => {
      const id = tokenIds[index];
      return typeof id === 'string' ? withProjectedTokenId({ ...token }, id) : token;
    });
    return { ...set, tokens };
  });
}

export function tokenSetsFromStore(store: TokenStore): {
  tokenSets: CrystalTokenSet[];
  themeGroups: CrystalThemeGroup[];
  baseFontSize: number;
} {
  const serialized = serializeTokenStore(store);
  const bySet = new Map<string, CrystalToken[]>();
  for (const token of Object.values(serialized.tokens)) {
    const list = bySet.get(token.tokenSetId) ?? [];
    list.push(
      withProjectedTokenId(
        { path: token.path, type: token.type, value: token.value,
          ...(token.description === undefined ? {} : { description: token.description }) },
        token.id,
      ),
    );
    bySet.set(token.tokenSetId, list);
  }
  const tokenSets: CrystalTokenSet[] = serialized.tokenSetOrder.map((id) => ({
    id,
    name: serialized.tokenSets[id]?.name ?? id,
    status: serialized.tokenSetStatuses[id] ?? 'enabled',
    tokens: (bySet.get(id) ?? []).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  }));
  const themeGroups: CrystalThemeGroup[] = Object.values(serialized.themeGroups)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((group) => ({
      id: group.id,
      name: group.name,
      activeThemeId: serialized.activeThemes[group.id] ?? null,
      themes: group.themeIds.flatMap((themeId) => {
        const theme = serialized.themes[themeId];
        return theme ? [{ id: theme.id, name: theme.name, sets: theme.tokenSetStatuses }] : [];
      }),
    }));
  return { tokenSets, themeGroups, baseFontSize: store.getBaseFontSize() };
}
