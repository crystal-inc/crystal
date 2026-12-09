import { serializeTokenStore, type TokenStore } from '@repo/engine/tokens';
import type {
  CrystalThemeGroup,
  CrystalToken,
  CrystalTokenSet,
} from '../model/types';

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
      token.description === undefined
        ? { path: token.path, type: token.type, value: token.value }
        : {
            path: token.path,
            type: token.type,
            value: token.value,
            description: token.description,
          },
    );
    bySet.set(token.tokenSetId, list);
  }
  const tokenSets: CrystalTokenSet[] = serialized.tokenSetOrder.map((id) => ({
    id,
    name: serialized.tokenSets[id]?.name ?? id,
    status: serialized.tokenSetStatuses[id] ?? 'enabled',
    tokens: (bySet.get(id) ?? []).sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    ),
  }));
  const themeGroups: CrystalThemeGroup[] = Object.values(serialized.themeGroups)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((group) => ({
      id: group.id,
      name: group.name,
      activeThemeId: serialized.activeThemes[group.id] ?? null,
      themes: group.themeIds.flatMap((themeId) => {
        const theme = serialized.themes[themeId];
        return theme
          ? [{ id: theme.id, name: theme.name, sets: theme.tokenSetStatuses }]
          : [];
      }),
    }));
  return { tokenSets, themeGroups, baseFontSize: store.getBaseFontSize() };
}
