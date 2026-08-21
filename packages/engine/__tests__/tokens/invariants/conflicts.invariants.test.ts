import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import {
  TokenStore,
  deriveNameConflicts,
  parseTokenId,
  type MaterializedToken,
  type MaterializedTokenSet,
  type Token,
  type TokenConflictSource,
  type TokenId,
  type TokenTheme,
  type TokenThemeGroup,
} from '../../../src/tokens';
import { NameOwnershipIndex } from '../../../src/tokens/NameOwnershipIndex';

const NUMBER_TOKEN: Token = {
  name: 'value',
  type: 'number',
  value: { type: 'number', source: '1' },
};

const wellFormedName = fc.oneof(
  fc.string({ unit: 'grapheme', minLength: 1, maxLength: 8 }),
  fc.constantFrom('\0', '\uFFFD', 'e\u0301', '😀', '𝄞'),
);

function tokenMap(
  tokens: Readonly<Record<string, MaterializedToken>>,
): ReadonlyMap<TokenId, MaterializedToken> {
  return new Map(
    Object.entries(tokens).map(([id, token]) => [id as TokenId, token]),
  );
}

function openStore(ydoc = new Y.Doc()): {
  readonly ydoc: Y.Doc;
  readonly store: TokenStore;
} {
  return {
    ydoc,
    store: new TokenStore(
      ydoc,
      ydoc.getMap<Y.Map<unknown>>('tokenSets'),
      ydoc.getMap<Y.Map<unknown>>('themes'),
      ydoc.getMap<Y.Map<unknown>>('themeGroups'),
      ydoc.getMap<string>('activeThemes'),
      ydoc.getMap<string>('tokenSetStatuses'),
      Symbol('conflicts-invariants-test'),
    ),
  };
}

function fork(source: Y.Doc): {
  readonly ydoc: Y.Doc;
  readonly store: TokenStore;
} {
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source));
  return openStore(ydoc);
}

function mergeBoth(left: Y.Doc, right: Y.Doc, reverse = false): void {
  const leftUpdate = Y.encodeStateAsUpdate(left);
  const rightUpdate = Y.encodeStateAsUpdate(right);
  if (reverse) {
    Y.applyUpdate(right, leftUpdate);
    Y.applyUpdate(left, rightUpdate);
  } else {
    Y.applyUpdate(left, rightUpdate);
    Y.applyUpdate(right, leftUpdate);
  }
}

function tokenId(raw: string): TokenId {
  return parseTokenId(raw);
}

function addToken(
  store: TokenStore,
  setId: string,
  rawId: string,
  path: string,
): TokenId {
  const id = tokenId(rawId);
  const result = store.setToken(setId, id, {
    ...NUMBER_TOKEN,
    id,
    setId,
    path,
    name: path,
  });
  if (!result.ok) throw new Error(`test setup failed: ${result.reason}`);
  return id;
}

describe('deterministic conflict invariants', () => {
  it('keeps incremental deltas equal to a freshly rebuilt four-kind projector', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom('path', 'setName', 'collectionName', 'modeScope'),
          {
            minLength: 1,
            maxLength: 40,
          },
        ),
        (operations) => {
          const makeToken = (
            id: string,
            setId: string,
            path: string,
          ): MaterializedToken => ({
            ...NUMBER_TOKEN,
            id: tokenId(id),
            setId,
            path,
            name: path,
          });
          const sets = new Map<string, MaterializedTokenSet>([
            [
              'aa',
              {
                id: 'aa',
                name: 'Same set',
                tokens: tokenMap({
                  'aa-a': makeToken('aa-a', 'aa', 'same'),
                  'aa-z': makeToken('aa-z', 'aa', 'same'),
                }),
              },
            ],
            [
              'z',
              {
                id: 'z',
                name: 'Same set',
                tokens: tokenMap({
                  'z-a': makeToken('z-a', 'z', 'same'),
                  'z-z': makeToken('z-z', 'z', 'same'),
                }),
              },
            ],
          ]);
          const themeGroups = new Map<string, TokenThemeGroup>([
            [
              'collection-a',
              { id: 'collection-a', name: 'Same collection', themeIds: [] },
            ],
            [
              'collection-z',
              { id: 'collection-z', name: 'Same collection', themeIds: [] },
            ],
          ]);
          const themes = new Map<string, TokenTheme>([
            [
              'mode-a',
              { id: 'mode-a', groupId: 'aa', name: 'Same mode', sets: [] },
            ],
            [
              'mode-z',
              { id: 'mode-z', groupId: 'aa', name: 'Same mode', sets: [] },
            ],
            [
              'mode-b',
              { id: 'mode-b', groupId: 'z', name: 'Same mode', sets: [] },
            ],
            [
              'mode-c',
              { id: 'mode-c', groupId: 'z', name: 'Same mode', sets: [] },
            ],
          ]);
          const source: TokenConflictSource = { sets, themeGroups, themes };
          const index = new NameOwnershipIndex();
          index.rebuildSets(sets);
          index.rebuildTokenThemeGroups(themeGroups);
          index.rebuildTokenThemes(themes);
          let aaPath = 'same';
          let aaSetName = 'Same set';
          let themeGroupName = 'Same collection';
          let themeGroupId = 'z';

          expect(index.getConflicts()).toEqual(deriveNameConflicts(source));
          expect(
            new Set(index.getConflicts().map(({ kind }) => kind)).size,
          ).toBe(4);

          for (const operation of operations) {
            if (operation === 'path') {
              const nextPath = aaPath === 'same' ? 'unique' : 'same';
              const set = sets.get('aa')!;
              sets.set('aa', {
                ...set,
                tokens: new Map(set.tokens).set(
                  tokenId('aa-a'),
                  makeToken('aa-a', 'aa', nextPath),
                ),
              });
              index.applySetChanges([
                {
                  kind: 'token',
                  setId: 'aa',
                  tokenId: tokenId('aa-a'),
                  previousPath: aaPath,
                  path: nextPath,
                },
              ]);
              aaPath = nextPath;
            } else if (operation === 'setName') {
              aaSetName = aaSetName === 'Same set' ? 'Unique set' : 'Same set';
              const set = sets.get('aa')!;
              sets.set('aa', { ...set, name: aaSetName });
              index.applySetChanges([
                { kind: 'name', setId: 'aa', name: aaSetName },
              ]);
            } else if (operation === 'collectionName') {
              const previous = themeGroups.get('collection-a')!;
              themeGroupName =
                themeGroupName === 'Same collection'
                  ? 'Unique collection'
                  : 'Same collection';
              const tokenThemeGroup = { ...previous, name: themeGroupName };
              themeGroups.set('collection-a', tokenThemeGroup);
              index.applyTokenThemeGroupChanges([
                { id: 'collection-a', previous, tokenThemeGroup },
              ]);
            } else {
              themeGroupId = themeGroupId === 'z' ? 'aaa' : 'z';
              for (const id of ['mode-b', 'mode-c']) {
                const previous = themes.get(id)!;
                const tokenTheme = { ...previous, groupId: themeGroupId };
                themes.set(id, tokenTheme);
                index.applyTokenThemeChanges([{ id, previous, tokenTheme }]);
              }
            }
            expect(index.getConflicts()).toEqual(deriveNameConflicts(source));
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('is stable across ID/name and container permutations', () => {
    fc.assert(
      fc.property(
        wellFormedName,
        fc.uniqueArray(fc.nat({ max: 10_000 }), { minLength: 4, maxLength: 4 }),
        fc.array(fc.nat(), { minLength: 4, maxLength: 4 }),
        fc.array(fc.nat(), { minLength: 4, maxLength: 4 }),
        (name, rawIds, firstKeys, secondKeys) => {
          const ids = rawIds.map((id) => `set-${id}`);
          const order = (keys: readonly number[]) =>
            ids
              .map((id, index) => ({ id, key: keys[index] ?? 0 }))
              .sort(
                (left, right) =>
                  left.key - right.key || (left.id < right.id ? -1 : 1),
              )
              .map(({ id }) => id);
          const makeSets = (
            orderedIds: readonly string[],
          ): Map<string, MaterializedTokenSet> =>
            new Map(
              orderedIds.map((id) => [id, { id, name, tokens: new Map() }]),
            );

          const first = deriveNameConflicts({
            sets: makeSets(order(firstKeys)),
            themes: new Map(),
            themeGroups: new Map(),
          });
          const second = deriveNameConflicts({
            sets: makeSets(order(secondKeys)),
            themes: new Map(),
            themeGroups: new Map(),
          });
          expect(first).toEqual(second);
          expect(first).toEqual([
            {
              kind: 'TokenSetNameConflict',
              name,
              conflictingIds: [...ids].sort((left, right) =>
                left < right ? -1 : left > right ? 1 : 0,
              ),
            },
          ]);
        },
      ),
    );
  });

  it('converges offline updates to the same sorted token conflict', () => {
    fc.assert(
      fc.property(
        wellFormedName,
        fc.uniqueArray(fc.nat({ max: 10_000 }), { minLength: 2, maxLength: 2 }),
        fc.boolean(),
        (name, rawIds, reverse) => {
          const path = `scope.${name}`;
          const ids = rawIds.map((id) => tokenId(`var-${id}`));
          const baseline = openStore();
          baseline.store.addSet({ id: 'set', name: 'Tokens', tokens: {} });
          const left = fork(baseline.ydoc);
          const right = fork(baseline.ydoc);
          addToken(left.store, 'set', ids[0]!, path);
          addToken(right.store, 'set', ids[1]!, path);

          mergeBoth(left.ydoc, right.ydoc, reverse);

          const expected = [
            {
              kind: 'TokenNameConflict',
              setId: 'set',
              path,
              conflictingIds: [...ids].sort((a, b) =>
                a < b ? -1 : a > b ? 1 : 0,
              ),
            },
          ];
          expect(left.store.getNameConflicts()).toEqual(expected);
          expect(right.store.getNameConflicts()).toEqual(expected);
        },
      ),
      { numRuns: 100 },
    );
  });
});
