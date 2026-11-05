import * as Y from 'yjs';
import {
  TokenStore,
  applyPreparedTokenStoreImport,
  prepareTokenStoreImport,
  type PropertySourceTokenSnapshot,
  type SerializedTokenStoreV1,
} from '@repo/engine/tokens';
import type { CrystalDocument, CrystalNode } from '../model/types';

/** Reuse the engine's theme/status/alias context for the few authoring forms that need expansion. */
export function createTextTokenContext(
  doc: CrystalDocument,
  sources: readonly CrystalDocument[] = [],
  inheritTokens = false,
): {
  forNode(node: CrystalNode): PropertySourceTokenSnapshot;
  dispose(): void;
} {
  const definitions = inheritTokens ? (sources[0] ?? doc) : doc;
  const sets = new Map(definitions.tokenSets.map((set) => [set.id, set]));
  const groups = new Map(definitions.themeGroups.map((group) => [group.id, group]));
  const nodes = new Map<string, CrystalNode>();
  for (const source of [...sources].reverse().concat(doc)) {
    for (const [id, node] of source.nodes) nodes.set(id, node);
  }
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
  const prepared = prepareTokenStoreImport(store, state, 'replace');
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
  return {
    forNode(node) {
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
        current =
          current.parentId === null ? undefined : nodes.get(current.parentId);
      }
      const snapshot = store.getResolutionSnapshot({ themeOverrides: themes });
      return {
        values: new Map(
          [...snapshot.flatContext].map(([path, token]) => [path, token.value]),
        ),
        enabledPaths: snapshot.enabledPaths,
      };
    },
    dispose() {
      store.destroy();
      ydoc.destroy();
    },
  };
}
