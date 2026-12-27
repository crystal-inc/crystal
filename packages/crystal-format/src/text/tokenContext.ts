import * as Y from 'yjs';
import {
  TokenStore,
  applyPreparedTokenStoreImport,
  findReferences,
  prepareTokenStoreImport,
  type PropertySourceTokenSnapshot,
  type SerializedTokenStoreV1,
  type TokenResolutionSnapshot,
} from '@repo/engine/tokens';
import { toPropertySourceTokenSnapshot } from '@repo/workspace';
import type {
  CrystalDocument,
  CrystalNode,
  CrystalToken,
  CrystalTokenSet,
} from '../model/types';

/** Every Token path a value names, in its source, its parts or its modifier. */
function referencedPaths(value: unknown): string[] {
  if (typeof value === 'string') return findReferences(value);
  return value !== null && typeof value === 'object'
    ? Object.values(value).flatMap(referencedPaths)
    : [];
}

/**
 * `sets` with only the Tokens `source` reaches, through aliases too. A path keeps its Token in
 * every set that has one: which set gives the value depends on the themes at the node.
 */
function reachedTokens(
  sets: readonly CrystalTokenSet[],
  source: string,
): CrystalTokenSet[] {
  const byPath = new Map<string, CrystalToken[]>();
  for (const token of sets.flatMap((set) => set.tokens)) {
    const same = byPath.get(token.path);
    if (same) same.push(token);
    else byPath.set(token.path, [token]);
  }
  const reached = new Set(findReferences(source));
  // A path added on the way is visited too.
  for (const path of reached)
    for (const token of byPath.get(path) ?? [])
      for (const next of referencedPaths(token.value)) reached.add(next);
  return sets.map((set) => ({
    ...set,
    tokens: set.tokens.filter((token) => reached.has(token.path)),
  }));
}

/**
 * Reuse the engine's theme/status/alias context for the few authoring forms that need expansion.
 * With `source`, it holds only the Tokens that source reaches: a store of all of them costs
 * tens of milliseconds in a large design system.
 */
export function createTextTokenContext(
  doc: Pick<
    CrystalDocument,
    'baseFontSize' | 'nodes' | 'tokenSets' | 'themeGroups'
  >,
  sources: readonly CrystalDocument[] = [],
  inheritTokens = false,
  source?: string,
): {
  forNode(node: CrystalNode): PropertySourceTokenSnapshot;
  resolutionForNode(node: CrystalNode): {
    snapshot: TokenResolutionSnapshot;
    themeIds: string[];
  };
  dispose(): void;
} {
  const definitions = inheritTokens ? (sources[0] ?? doc) : doc;
  const tokenSets =
    source === undefined
      ? definitions.tokenSets
      : reachedTokens(definitions.tokenSets, source);
  const sets = new Map(tokenSets.map((set) => [set.id, set]));
  const groups = new Map(
    definitions.themeGroups.map((group) => [group.id, group]),
  );
  const sourceNodes = new Map<string, CrystalNode>();
  for (const source of [...sources].reverse())
    for (const [id, node] of source.nodes) sourceNodes.set(id, node);
  const state: SerializedTokenStoreV1 = {
    kind: 'crystal-token-store',
    schemaVersion: 1,
    tokenSets: Object.fromEntries(
      [...sets.values()].map(({ id, name }) => [id, { id, name }]),
    ),
    tokens: Object.fromEntries(
      [...sets.values()].flatMap((set) =>
        set.tokens.map((token, index) => {
          const id = `${set.id}/${index}`;
          return [id, { id, tokenSetId: set.id, ...token }];
        }),
      ),
    ),
    tokenSetOrder: [...sets.keys()],
    tokenSetStatuses: Object.fromEntries(
      [...sets.values()].map(({ id, status }) => [id, status]),
    ),
    themeGroups: Object.fromEntries(
      [...groups.values()].map((group) => [
        group.id,
        {
          id: group.id,
          name: group.name,
          themeIds: group.themes.map(({ id }) => id),
        },
      ]),
    ),
    themes: Object.fromEntries(
      [...groups.values()].flatMap((group) =>
        group.themes.map((theme) => [
          theme.id,
          {
            id: theme.id,
            name: theme.name,
            themeGroupId: group.id,
            tokenSetStatuses: theme.sets,
          },
        ]),
      ),
    ),
    activeThemes: Object.fromEntries(
      [...groups.values()].flatMap((group) =>
        group.activeThemeId === null ? [] : [[group.id, group.activeThemeId]],
      ),
    ),
    metadata: { baseFontSize: definitions.baseFontSize },
  };
  const ydoc = new Y.Doc();
  const store = new TokenStore(
    ydoc,
    ydoc.getMap('tokenSets'),
    ydoc.getMap('themes'),
    ydoc.getMap('themeGroups'),
    ydoc.getMap('activeThemes'),
    ydoc.getMap('tokenSetStatuses'),
    'crystal-text',
  );
  // An import takes every Token or none. A document may hold one it refuses (a `sizing` of
  // "12pt"), which its own store keeps and cannot resolve: import the others, then write that
  // one as the document's store holds it, so only what follows it stays unresolved.
  let prepared = prepareTokenStoreImport(store, state, 'replace');
  const refused = new Set(
    prepared.ok
      ? []
      : prepared.diagnostics.flatMap(({ path }) =>
          path[0] === 'tokens' ? [String(path[1])] : [],
        ),
  );
  if (refused.size > 0)
    prepared = prepareTokenStoreImport(
      store,
      {
        ...state,
        tokens: Object.fromEntries(
          Object.entries(state.tokens).filter(([id]) => !refused.has(id)),
        ),
      },
      'replace',
    );
  if (!prepared.ok) {
    store.destroy();
    ydoc.destroy();
    throw new Error(
      prepared.diagnostics.map(({ message }) => message).join('; '),
    );
  }
  const applied = applyPreparedTokenStoreImport(store, prepared.value);
  if (!applied.ok) {
    store.destroy();
    ydoc.destroy();
    throw new Error('Token context could not be prepared');
  }
  for (const id of refused) {
    const { tokenSetId, path, type, value } = state.tokens[id]!;
    const [tokenId] = store.allocateTokenIdentities(1);
    const name = path.slice(path.lastIndexOf('.') + 1);
    store.setToken(tokenSetId, tokenId!, { path, name, type, value });
  }
  function themeOverrides(node: CrystalNode): Record<string, string> {
    const themes: Record<string, string> = {};
    const seen = new Set<string>();
    let current: CrystalNode | undefined = node;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      const overrides = current.attrs.themes;
      if (
        overrides !== null &&
        typeof overrides === 'object' &&
        !Array.isArray(overrides)
      ) {
        for (const [group, theme] of Object.entries(overrides)) {
          if (!Object.hasOwn(themes, group) && typeof theme === 'string')
            themes[group] = theme;
        }
      }
      const parentId: string | null = current.parentId;
      current =
        parentId === null
          ? undefined
          : (doc.nodes.get(parentId) ?? sourceNodes.get(parentId));
    }
    return themes;
  }
  return {
    resolutionForNode(node) {
      const overrides = themeOverrides(node);
      const snapshot = store.getResolutionSnapshot({
        themeOverrides: overrides,
      });
      const themeIds = [...groups.values()].flatMap((group) => {
        const override = overrides[group.id];
        const selected = override ?? group.activeThemeId;
        return selected && group.themes.some((theme) => theme.id === selected)
          ? [selected]
          : [];
      });
      return { snapshot, themeIds };
    },
    forNode(node) {
      return toPropertySourceTokenSnapshot(
        store.getResolutionSnapshot({ themeOverrides: themeOverrides(node) }),
      );
    },
    dispose() {
      store.destroy();
      ydoc.destroy();
    },
  };
}
