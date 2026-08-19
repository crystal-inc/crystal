import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import {
  TokenStore,
  deriveNameConflicts,
  parseTokenId,
  type Token,
  type MaterializedToken,
  type MaterializedTokenSet,
  type TokenThemeGroup,
  type TokenConflictSource,
  type TokenId,
  type TokenTheme,
} from '../../src/tokens';
import {
  applyPreparedTokenStoreImport,
  prepareTokenStoreImport,
  serializeTokenStore,
} from '@repo/engine/tokens';
import { NameOwnershipIndex } from '../../src/tokens/NameOwnershipIndex';

const NUMBER_TOKEN: Token = {
  name: 'value',
  type: 'number',
  value: { type: 'number', source: '1' },
};

function tokenMap(
  tokens: Readonly<Record<string, MaterializedToken>>,
): ReadonlyMap<TokenId, MaterializedToken> {
  return new Map(Object.entries(tokens).map(([id, token]) => [id as TokenId, token]));
}

function openStore(
  ydoc = new Y.Doc(),
  onTokenStoreWork?: (stats: { readonly flatTokensVisited: number }) => void,
): {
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
      Symbol('conflicts-test'),
      { onTokenStoreWork },
    ),
  };
}

function fork(
  source: Y.Doc,
  onTokenStoreWork?: (stats: { readonly flatTokensVisited: number }) => void,
): {
  readonly ydoc: Y.Doc;
  readonly store: TokenStore;
} {
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source));
  return openStore(ydoc, onTokenStoreWork);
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

function addToken(store: TokenStore, setId: string, rawId: string, path: string): TokenId {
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

describe('local token name uniqueness', () => {
  it('rejects same-name create and rename with the canonical tag and sorted stable IDs', () => {
    const { store } = openStore();
    expect(store.addSet({ id: 'set', name: 'Tokens', tokens: {} }).ok).toBe(true);
    const occupied = addToken(store, 'set', 'var-z', 'color.primary');
    const movable = addToken(store, 'set', 'var-a', 'color.secondary');

    expect(
      store.setToken('set', tokenId('var-new'), {
        ...NUMBER_TOKEN,
        id: tokenId('var-new'),
        setId: 'set',
        path: 'color.primary',
        name: 'color.primary',
      }),
    ).toEqual({
      ok: false,
      reason: 'TokenNameConflict',
      conflictingIds: [occupied],
    });
    expect(store.renameToken(movable, 'color.secondary', 'color.primary')).toEqual({
      ok: false,
      reason: 'TokenNameConflict',
      conflictingIds: [occupied],
    });
    expect(store.getToken(movable)?.path).toBe('color.secondary');
  });

  it('preflights batch swaps, vacated destinations, and final collisions atomically', () => {
    const { store } = openStore();
    store.addSet({ id: 'set', name: 'Tokens', tokens: {} });
    const a = addToken(store, 'set', 'var-a', 'group.a');
    const b = addToken(store, 'set', 'var-b', 'group.b');
    const blocker = addToken(store, 'set', 'var-blocker', 'next.blocked');

    expect(
      store.renameTokensBatch('set', [
        { tokenId: a, expectedPath: 'group.a', newPath: 'group.b' },
        { tokenId: b, expectedPath: 'group.b', newPath: 'group.a' },
      ]),
    ).toEqual({ ok: true });

    const rejected = store.renameTokensBatch('set', [
      { tokenId: a, expectedPath: 'group.b', newPath: 'next.free' },
      { tokenId: b, expectedPath: 'group.a', newPath: 'next.blocked' },
    ]);
    expect(rejected).toEqual({
      ok: false,
      reason: 'TokenNameConflict',
      conflictingIds: [blocker],
    });
    expect(store.getToken(a)?.path).toBe('group.b');
    expect(store.getToken(b)?.path).toBe('group.a');

    expect(
      store.renameTokensBatch('set', [
        { tokenId: a, expectedPath: 'group.b', newPath: 'same.final' },
        { tokenId: b, expectedPath: 'group.a', newPath: 'same.final' },
      ]),
    ).toEqual({
      ok: false,
      reason: 'TokenNameConflict',
      conflictingIds: [a, b],
    });
    expect(store.getToken(a)?.path).toBe('group.b');
    expect(store.getToken(b)?.path).toBe('group.a');
  });

  it('keeps move and duplicate destination collisions atomic', () => {
    const { store } = openStore();
    store.addSet({ id: 'source', name: 'Source', tokens: {} });
    store.addSet({ id: 'destination', name: 'Destination', tokens: {} });
    const source = addToken(store, 'source', 'var-source', 'source.path');
    const occupied = addToken(store, 'destination', 'var-occupied', 'taken.path');

    expect(
      store.moveToken({
        tokenId: source,
        expectedSource: { setId: 'source', path: 'source.path' },
        destination: { setId: 'destination', path: 'taken.path' },
      }),
    ).toEqual({
      ok: false,
      reason: 'TokenNameConflict',
      conflictingIds: [occupied],
    });
    expect(
      store.duplicateTokenAsNew({
        tokenId: source,
        destination: { setId: 'destination', path: 'taken.path' },
      }),
    ).toEqual({
      ok: false,
      reason: 'TokenNameConflict',
      conflictingIds: [occupied],
    });
    expect(store.getTokenLocation(source)).toEqual({
      kind: 'Found',
      tokenId: source,
      location: { setId: 'source', path: 'source.path' },
    });
  });

  it('preflights every batch duplicate destination and persists zero copies on a late conflict', () => {
    const { store } = openStore();
    store.addSet({ id: 'source', name: 'Source', tokens: {} });
    store.addSet({ id: 'destination', name: 'Destination', tokens: {} });
    const a = addToken(store, 'source', 'var-a', 'group.a');
    const b = addToken(store, 'source', 'var-b', 'group.b');
    const blocker = addToken(store, 'destination', 'var-blocker', 'copy.b');

    const result = store.duplicateTokensBatch([
      { tokenId: a, destination: { setId: 'destination', path: 'copy.a' } },
      { tokenId: b, destination: { setId: 'destination', path: 'copy.b' } },
    ]);

    expect(result).toEqual({
      ok: false,
      reason: 'TokenNameConflict',
      conflictingIds: [blocker],
    });
    expect(store.getTokenAtPath('destination', 'copy.a').kind).toBe('Missing');
    expect(store.getTokenAtPath('destination', 'copy.b')).toEqual({
      kind: 'Found',
      setId: 'destination',
      path: 'copy.b',
      tokenId: blocker,
    });
  });

  it('rejects duplicate planned paths from remote same-path sources in either input order', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Tokens', tokens: {} });
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    const a = addToken(left.store, 'set', 'var-a', 'group.same');
    const z = addToken(right.store, 'set', 'var-z', 'group.same');
    mergeBoth(left.ydoc, right.ydoc);

    for (const sources of [
      [a, z],
      [z, a],
    ]) {
      const result = left.store.duplicateTokensBatch(
        sources.map((tokenId) => ({
          tokenId,
          destination: { setId: 'set', path: 'copy.same' },
        })),
      );
      expect(result.ok).toBe(false);
      if (result.ok || result.reason !== 'TokenNameConflict') {
        throw new Error('expected TokenNameConflict');
      }
      expect(result.conflictingIds).toEqual([...result.conflictingIds].sort());
      expect(result.conflictingIds).toHaveLength(2);
      expect(left.store.getTokenAtPath('set', 'copy.same').kind).toBe('Missing');
    }
  });
});

describe('remote token identity conflicts', () => {
  it('invalidates every cached old and new path when a duplicate ID appears and clears', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'left-set', name: 'Left', tokens: {} });
    baseline.store.addSet({ id: 'right-set', name: 'Right', tokens: {} });
    const leftWork = vi.fn();
    const left = fork(baseline.ydoc, leftWork);
    const right = fork(baseline.ydoc);
    const sharedId = addToken(left.store, 'left-set', 'shared-id', 'left.path');
    addToken(right.store, 'right-set', 'shared-id', 'right.path');

    expect(left.store.getFlatContext().has('left.path')).toBe(true);
    expect(right.store.getFlatContext().has('right.path')).toBe(true);
    leftWork.mockClear();
    mergeBoth(left.ydoc, right.ydoc);

    expect(left.store.getTokenLocation(sharedId).kind).toBe('TokenLocationConflict');
    expect(left.store.getFlatContext().has('left.path')).toBe(false);
    expect(left.store.getFlatContext().has('right.path')).toBe(false);
    expect(leftWork).toHaveBeenLastCalledWith(expect.objectContaining({ flatTokensVisited: 4 }));

    const rightTokens = right.ydoc
      .getMap<Y.Map<unknown>>('tokenSets')
      .get('right-set')!
      .get('tokens') as Y.Map<Y.Map<unknown>>;
    rightTokens.delete(sharedId);
    leftWork.mockClear();
    mergeBoth(left.ydoc, right.ydoc);

    expect(left.store.getTokenLocation(sharedId)).toMatchObject({
      kind: 'Found',
      location: { setId: 'left-set', path: 'left.path' },
    });
    expect(left.store.getFlatContext().has('left.path')).toBe(true);
    expect(left.store.getFlatContext().has('right.path')).toBe(false);
    expect(leftWork).toHaveBeenLastCalledWith(expect.objectContaining({ flatTokensVisited: 4 }));
  });
});

describe('local set, collection, and mode name uniqueness', () => {
  it('rejects set create and rename collisions', () => {
    const { store } = openStore();
    store.addSet({ id: 'set-z', name: 'Tokens', tokens: {} });
    store.addSet({ id: 'set-a', name: 'Other', tokens: {} });

    expect(store.addSet({ id: 'set-new', name: 'Tokens', tokens: {} })).toEqual({
      ok: false,
      reason: 'TokenSetNameConflict',
      conflictingIds: ['set-z'],
    });
    expect(store.updateSet('set-a', { name: 'Tokens' })).toEqual({
      ok: false,
      reason: 'TokenSetNameConflict',
      conflictingIds: ['set-z'],
    });
    expect(store.getSet('set-a')?.name).toBe('Other');
  });

  it('rejects collection collisions and mode collisions only within the same group', () => {
    const { store } = openStore();
    store.addTokenThemeGroup({
      id: 'collection-z',
      name: 'Theme',
      themeIds: [],
    });
    expect(
      store.addTokenThemeGroup({
        id: 'collection-a',
        name: 'Theme',
        themeIds: [],
      }),
    ).toEqual({
      ok: false,
      reason: 'ThemeGroupNameConflict',
      conflictingIds: ['collection-z'],
    });

    store.addTokenTheme({
      id: 'mode-z',
      name: 'Dark',
      groupId: 'Theme',
      sets: [],
    });
    expect(
      store.addTokenTheme({
        id: 'mode-a',
        name: 'Dark',
        groupId: 'Theme',
        sets: [],
      }),
    ).toEqual({
      ok: false,
      reason: 'ThemeNameConflict',
      conflictingIds: ['mode-z'],
    });
    expect(
      store.addTokenTheme({
        id: 'mode-other',
        name: 'Dark',
        groupId: 'Density',
        sets: [],
      }).ok,
    ).toBe(true);
    expect(store.updateTokenTheme('mode-other', { groupId: 'Theme' })).toEqual({
      ok: false,
      reason: 'ThemeNameConflict',
      conflictingIds: ['mode-z'],
    });
    expect(store.getTokenTheme('mode-other')).toMatchObject({
      groupId: 'Density',
      name: 'Dark',
    });
  });

  /**
   * The other half of id-scoped Token Theme names: inside ONE Group they still
   * collide. Without this, "different Groups do not collide" could be passing
   * because nothing collides anywhere.
   */
  it('scopes Theme name uniqueness to the Group ID, not the Group name', () => {
    const { store } = openStore();
    store.addTokenThemeGroup({ id: 'scheme', name: 'Scheme', themeIds: [] });
    store.addTokenThemeGroup({ id: 'density', name: 'Density', themeIds: [] });
    expect(
      store.addTokenTheme({ id: 'dark-a', groupId: 'scheme', name: 'Dark', sets: [] }).ok,
    ).toBe(true);

    // Same name, same Group — refused.
    expect(
      store.addTokenTheme({ id: 'dark-z', groupId: 'scheme', name: 'Dark', sets: [] }),
    ).toEqual({
      ok: false,
      reason: 'ThemeNameConflict',
      conflictingIds: ['dark-a'],
    });

    // Same name, a different Group — allowed, and reported as no conflict.
    expect(
      store.addTokenTheme({ id: 'dark-z', groupId: 'density', name: 'Dark', sets: [] }).ok,
    ).toBe(true);
    expect(store.getNameConflicts()).toEqual([]);

    // And moving it back in collides again, by id.
    expect(store.updateTokenTheme('dark-z', { groupId: 'scheme' })).toEqual({
      ok: false,
      reason: 'ThemeNameConflict',
      conflictingIds: ['dark-a'],
    });
  });

  it('rejects malformed UTF-16 before persisting any named entity', () => {
    const { store } = openStore();
    expect(store.addSet({ id: 'bad-set', name: '\uD800', tokens: {} })).toEqual({
      ok: false,
      reason: 'InvalidName',
      validationError: 'Name must be well-formed UTF-16',
    });
    store.addSet({ id: 'set', name: 'Tokens', tokens: {} });
    expect(
      store.setToken('set', tokenId('var-bad'), {
        ...NUMBER_TOKEN,
        id: tokenId('var-bad'),
        setId: 'set',
        path: 'bad.\uDC00',
        name: 'bad.\uDC00',
      }),
    ).toEqual({
      ok: false,
      reason: 'InvalidName',
      validationError: 'Token path must be well-formed UTF-16',
    });
    expect(
      store.addTokenThemeGroup({
        id: 'bad-collection',
        name: '\uD801',
        themeIds: [],
      }).ok,
    ).toBe(false);
    // A Token Theme's `groupId` is an IDENTITY, not a display name, so a
    // malformed one throws the way its sibling `id` does rather than answering
    // with a structured `InvalidName` the way the user-typed names above do.
    expect(() =>
      store.addTokenTheme({
        id: 'bad-mode',
        name: 'Mode',
        groupId: '\uDC00',
        sets: [],
      }),
    ).toThrow(
      expect.objectContaining({ code: 'TokenDataValidationFailed' }),
    );
    expect(store.getSet('bad-set')).toBeUndefined();
    expect(store.getToken(tokenId('var-bad'))).toBeUndefined();
    expect(store.getTokenThemeGroup('bad-collection')).toBeUndefined();
    expect(store.getTokenTheme('bad-mode')).toBeUndefined();
  });
});

describe('offline conflict convergence', () => {
  it('preserves offline same-name tokens and exposes identical deterministic conflict state', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Tokens', tokens: {} });
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    const leftId = addToken(left.store, 'set', 'var-z', 'shared.path');
    const rightId = addToken(right.store, 'set', 'var-a', 'shared.path');

    mergeBoth(left.ydoc, right.ydoc);

    const expected = [
      {
        kind: 'TokenNameConflict',
        setId: 'set',
        path: 'shared.path',
        conflictingIds: [rightId, leftId],
      },
    ];
    expect(left.store.getNameConflicts()).toEqual(expected);
    expect(right.store.getNameConflicts()).toEqual(expected);
    expect(left.store.getToken(leftId)?.path).toBe('shared.path');
    expect(left.store.getToken(rightId)?.path).toBe('shared.path');
    expect(left.store.getSet('set')?.tokens.size).toBe(2);
  });

  it('converges after offline renames regardless of update order and can resolve by stable ID', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Tokens', tokens: {} });
    const a = addToken(baseline.store, 'set', 'var-a', 'left.path');
    const z = addToken(baseline.store, 'set', 'var-z', 'right.path');
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    left.store.renameToken(a, 'left.path', 'same.path');
    right.store.renameToken(z, 'right.path', 'same.path');

    mergeBoth(left.ydoc, right.ydoc, true);
    expect(left.store.getNameConflicts()).toEqual(right.store.getNameConflicts());
    expect(left.store.getNameConflicts()).toEqual([
      {
        kind: 'TokenNameConflict',
        setId: 'set',
        path: 'same.path',
        conflictingIds: [a, z],
      },
    ]);

    expect(left.store.renameToken(z, 'same.path', 'resolved.path')).toEqual({
      ok: true,
    });
    expect(left.store.getNameConflicts()).toEqual([]);
    expect(left.store.getToken(a)?.path).toBe('same.path');
    expect(left.store.getToken(z)?.path).toBe('resolved.path');
  });

  it('preserves remote set conflicts without changing ID order, statuses, or cascade', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set-a', name: 'Alpha', tokens: {} });
    baseline.store.addSet({ id: 'set-z', name: 'Zulu', tokens: {} });
    addToken(baseline.store, 'set-a', 'var-a', 'shared');
    addToken(baseline.store, 'set-z', 'var-z', 'shared');
    baseline.store.setTokenSetStatus('set-a', 'reference-only');
    baseline.store.setTokenSetStatus('set-z', 'enabled');
    const order = baseline.store.getSetOrder();
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    left.store.updateSet('set-a', { name: 'Same' });
    right.store.updateSet('set-z', { name: 'Same' });

    mergeBoth(left.ydoc, right.ydoc);
    expect(left.store.getNameConflicts()).toContainEqual({
      kind: 'TokenSetNameConflict',
      name: 'Same',
      conflictingIds: ['set-a', 'set-z'],
    });
    expect(left.store.getSetOrder()).toEqual(order);
    expect(left.store.getTokenSetStatus('set-a')).toBe('reference-only');
    expect(left.store.getTokenSetStatus('set-z')).toBe('enabled');
    expect(left.store.getFlatContext().get('shared')?.id).toBe(tokenId('var-z'));
  });

  it('converges offline set, collection, and mode duplicates in either merge order', () => {
    const left = openStore();
    const right = openStore();
    left.store.addSet({ id: 'set-z', name: 'Tokens', tokens: {} });
    right.store.addSet({ id: 'set-a', name: 'Tokens', tokens: {} });
    left.store.addTokenThemeGroup({
      id: 'collection-z',
      name: 'Theme',
      themeIds: [],
    });
    right.store.addTokenThemeGroup({
      id: 'collection-a',
      name: 'Theme',
      themeIds: [],
    });
    left.store.addTokenTheme({
      id: 'mode-z',
      groupId: 'collection-z',
      name: 'Dark',
      sets: [],
    });
    right.store.addTokenTheme({
      id: 'mode-a',
      groupId: 'collection-a',
      name: 'Dark',
      sets: [],
    });

    mergeBoth(left.ydoc, right.ydoc, true);

    const expected = [
      {
        kind: 'ThemeGroupNameConflict',
        name: 'Theme',
        conflictingIds: ['collection-a', 'collection-z'],
      },
      {
        kind: 'TokenSetNameConflict',
        name: 'Tokens',
        conflictingIds: ['set-a', 'set-z'],
      },
    ];
    // The two Groups collide by NAME, but each owns its own "Dark" — Token
    // Theme names are scoped to a Group by ID, so same-named Token Themes in
    // different Groups are not a conflict. Under the old name-scoped model the
    // two Groups shared one scope, so these two collided.
    expect(left.store.getNameConflicts()).toEqual(expected);
    expect(right.store.getNameConflicts()).toEqual(expected);
    expect(left.store.getSets().size).toBe(2);
    expect(left.store.getTokenThemeGroups().size).toBe(2);
    expect(left.store.getTokenThemes().size).toBe(2);
  });

  // A CRDT merge can leave two Tokens on one path; the local store keeps both
  // readable by identity and reports the conflict. The canonical store codec
  // refuses to import that document rather than silently dropping one of them
  // — 'duplicate path' is one of the stable diagnostic categories.
  it('keeps both IDs readable on a duplicate path and refuses the import structurally', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Tokens', tokens: {} });
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    const a = addToken(left.store, 'set', 'var-a', 'same.path');
    const z = addToken(right.store, 'set', 'var-z', 'same.path');
    mergeBoth(left.ydoc, right.ydoc, true);

    expect(left.store.getToken(a)?.id).toBe(a);
    expect(left.store.getToken(z)?.id).toBe(z);
    expect(left.store.getNameConflicts()).toEqual([
      {
        kind: 'TokenNameConflict',
        setId: 'set',
        path: 'same.path',
        conflictingIds: ['var-a', 'var-z'],
      },
    ]);

    const restored = openStore();
    const before = Y.encodeStateAsUpdate(restored.ydoc);
    const prepared = prepareTokenStoreImport(
      restored.store,
      serializeTokenStore(left.store),
      'replace',
    );
    expect(prepared).toEqual({
      ok: false,
      diagnostics: [
        {
          code: 'duplicate-path',
          path: ['tokens', 'var-z', 'path'],
          message: "Token path 'same.path' is duplicated in Set 'set'",
        },
      ],
    });
    expect(Y.encodeStateAsUpdate(restored.ydoc)).toEqual(before);
  });

  it('exports and restores duplicate set, collection, and mode names losslessly in both merge orders', () => {
    for (const reverse of [false, true]) {
      const left = openStore();
      const right = openStore();
      left.store.addSet({ id: 'set-z', name: 'Tokens', tokens: {} });
      right.store.addSet({ id: 'set-a', name: 'Tokens', tokens: {} });
      left.store.addTokenThemeGroup({
        id: 'collection-z',
        name: 'Theme',
        themeIds: [],
      });
      right.store.addTokenThemeGroup({
        id: 'collection-a',
        name: 'Theme',
        themeIds: [],
      });
      left.store.addTokenTheme({
        id: 'mode-z',
        groupId: 'collection-z',
        name: 'Dark',
        sets: [],
      });
      right.store.addTokenTheme({
        id: 'mode-a',
        groupId: 'collection-a',
        name: 'Dark',
        sets: [],
      });
      left.store.updateTokenThemeGroup('collection-z', { themeIds: ['mode-z'] });
      right.store.updateTokenThemeGroup('collection-a', { themeIds: ['mode-a'] });
      mergeBoth(left.ydoc, right.ydoc, reverse);

      const leftExport = serializeTokenStore(left.store);
      const rightExport = serializeTokenStore(right.store);
      expect(JSON.stringify(leftExport)).toBe(JSON.stringify(rightExport));

      const restored = openStore();
      const prepared = prepareTokenStoreImport(restored.store, leftExport, 'replace');
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      applyPreparedTokenStoreImport(restored.store, prepared.value);
      expect(restored.store.getNameConflicts()).toEqual(left.store.getNameConflicts());
      expect([...restored.store.getSets()].map(([id, set]) => [id, set.name]).sort()).toEqual([
        ['set-a', 'Tokens'],
        ['set-z', 'Tokens'],
      ]);
      expect(
        [...restored.store.getTokenThemeGroups()].map(([id, item]) => [id, item.name]).sort(),
      ).toEqual([
        ['collection-a', 'Theme'],
        ['collection-z', 'Theme'],
      ]);
      expect(
        [...restored.store.getTokenThemes()].map(([id, item]) => [id, item.name]).sort(),
      ).toEqual([
        ['mode-a', 'Dark'],
        ['mode-z', 'Dark'],
      ]);
    }
  });

  it('tracks zero, one, and many conflicts synchronously after remote rename and ID delete', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Tokens', tokens: {} });
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    const a = addToken(left.store, 'set', 'var-a', 'same');
    const b = addToken(right.store, 'set', 'var-b', 'same');
    mergeBoth(left.ydoc, right.ydoc);
    expect(left.store.getNameConflicts()).toHaveLength(1);

    expect(left.store.renameToken(b, 'same', 'different')).toEqual({
      ok: true,
    });
    expect(left.store.getNameConflicts()).toHaveLength(0);
    expect(left.store.renameToken(b, 'different', 'same')).toEqual({
      ok: false,
      reason: 'TokenNameConflict',
      conflictingIds: [a],
    });
    expect(left.store.removeToken(a).kind).toBe('Found');
    expect(left.store.getNameConflicts()).toHaveLength(0);
  });
});

describe('deterministic conflict derivation', () => {
  const wellFormedName = fc.oneof(
    fc.string({ unit: 'grapheme', minLength: 1, maxLength: 8 }),
    fc.constantFrom('\0', '\uFFFD', 'e\u0301', '😀', '𝄞'),
  );

  it('projects all four conflict kinds identically through full and indexed lanes', () => {
    const duplicateTokens = (setId: string): MaterializedTokenSet => ({
      id: setId,
      name: 'Same set',
      tokens: tokenMap({
        [`${setId}-z`]: {
          ...NUMBER_TOKEN,
          id: tokenId(`${setId}-z`),
          setId,
          path: 'same',
          name: 'same',
        },
        [`${setId}-a`]: {
          ...NUMBER_TOKEN,
          id: tokenId(`${setId}-a`),
          setId,
          path: 'same',
          name: 'same',
        },
      }),
    });
    const source = {
      sets: new Map([
        ['z', duplicateTokens('z')],
        ['aa', duplicateTokens('aa')],
      ]),
      themeGroups: new Map([
        ['collection-z', { id: 'collection-z', name: 'Same collection', themeIds: [] }],
        ['collection-a', { id: 'collection-a', name: 'Same collection', themeIds: [] }],
      ]),
      themes: new Map([
        ['mode-z', { id: 'mode-z', groupId: 'z', name: 'Same mode', sets: [] }],
        ['mode-a', { id: 'mode-a', groupId: 'z', name: 'Same mode', sets: [] }],
        ['mode-b', { id: 'mode-b', groupId: 'aa', name: 'Same mode', sets: [] }],
        ['mode-c', { id: 'mode-c', groupId: 'aa', name: 'Same mode', sets: [] }],
      ]),
    };
    const index = new NameOwnershipIndex();
    index.rebuildSets(source.sets);
    index.rebuildTokenThemeGroups(source.themeGroups);
    index.rebuildTokenThemes(source.themes);

    expect(index.getConflicts()).toEqual(deriveNameConflicts(source));
    expect(new Set(index.getConflicts().map(({ kind }) => kind))).toEqual(
      new Set([
        'TokenNameConflict',
        'TokenSetNameConflict',
        'ThemeGroupNameConflict',
        'ThemeNameConflict',
      ]),
    );
  });

  /**
   * The conflict list is user-facing, so its order is a contract rather than an
   * incidental consequence of the comparator. It went untested once and changed
   * silently during a rename; this pins it.
   *
   * A Token Theme conflict is ordered by its Group ID and then by the Token
   * Theme's name — the same shape as a Token conflict's `setId` then `path`.
   * Ordering by the Group's NAME would mean copying that name onto the record,
   * and a Group rename does not rebuild these records, so the copy would go
   * stale.
   */
  it('orders Theme conflicts by Group id, then by Theme name', () => {
    const index = new NameOwnershipIndex();
    index.rebuildTokenThemes(
      new Map([
        ['t1', { id: 't1', groupId: 'group-b', name: 'Solar', sets: [] }],
        ['t2', { id: 't2', groupId: 'group-b', name: 'Solar', sets: [] }],
        ['t3', { id: 't3', groupId: 'group-a', name: 'Winter', sets: [] }],
        ['t4', { id: 't4', groupId: 'group-a', name: 'Winter', sets: [] }],
        ['t5', { id: 't5', groupId: 'group-a', name: 'Autumn', sets: [] }],
        ['t6', { id: 't6', groupId: 'group-a', name: 'Autumn', sets: [] }],
      ]),
    );

    expect(
      index.getConflicts().map((conflict) =>
        conflict.kind === 'ThemeNameConflict'
          ? [conflict.groupId, conflict.name]
          : conflict.kind,
      ),
    ).toEqual([
      ['group-a', 'Autumn'],
      ['group-a', 'Winter'],
      ['group-b', 'Solar'],
    ]);
  });

  it('property: incremental deltas equal a freshly rebuilt four-kind projector after every mutation', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('path', 'setName', 'collectionName', 'modeScope'), {
          minLength: 1,
          maxLength: 40,
        }),
        (operations) => {
          const makeToken = (id: string, setId: string, path: string): MaterializedToken => ({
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
          const collections = new Map<string, TokenThemeGroup>([
            ['collection-a', { id: 'collection-a', name: 'Same collection', themeIds: [] }],
            ['collection-z', { id: 'collection-z', name: 'Same collection', themeIds: [] }],
          ]);
          const modes = new Map<string, TokenTheme>([
            [
              'mode-a',
              {
                id: 'mode-a',
                groupId: 'aa',
                name: 'Same mode',
                sets: [],
              },
            ],
            [
              'mode-z',
              {
                id: 'mode-z',
                groupId: 'aa',
                name: 'Same mode',
                sets: [],
              },
            ],
            ['mode-b', { id: 'mode-b', groupId: 'z', name: 'Same mode', sets: [] }],
            ['mode-c', { id: 'mode-c', groupId: 'z', name: 'Same mode', sets: [] }],
          ]);
          const source: TokenConflictSource = { sets, themeGroups: collections, themes: modes };
          const index = new NameOwnershipIndex();
          index.rebuildSets(sets);
          index.rebuildTokenThemeGroups(collections);
          index.rebuildTokenThemes(modes);
          let aaPath = 'same';
          let aaSetName = 'Same set';
          let collectionName = 'Same collection';
          let modeGroup = 'z';

          expect(index.getConflicts()).toEqual(deriveNameConflicts(source));
          expect(new Set(index.getConflicts().map(({ kind }) => kind)).size).toBe(4);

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
              index.applySetChanges([{ kind: 'name', setId: 'aa', name: aaSetName }]);
            } else if (operation === 'collectionName') {
              const previous = collections.get('collection-a')!;
              collectionName =
                collectionName === 'Same collection' ? 'Unique collection' : 'Same collection';
              const tokenThemeGroup = {
                ...previous,
                name: collectionName,
              };
              collections.set('collection-a', tokenThemeGroup);
              index.applyTokenThemeGroupChanges([{ id: 'collection-a', previous, tokenThemeGroup }]);
            } else {
              modeGroup = modeGroup === 'z' ? 'aaa' : 'z';
              for (const id of ['mode-b', 'mode-c']) {
                const previous = modes.get(id)!;
                const tokenTheme = { ...previous, groupId: modeGroup };
                modes.set(id, tokenTheme);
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

  it('property: ID/name and container permutations yield identical code-unit-sorted conflicts', () => {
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
              .sort((left, right) => left.key - right.key || (left.id < right.id ? -1 : 1))
              .map(({ id }) => id);
          const makeSets = (orderedIds: readonly string[]): Map<string, MaterializedTokenSet> =>
            new Map(orderedIds.map((id) => [id, { id, name, tokens: new Map() }]));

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

  it('property: offline update order converges to the same sorted token conflict', () => {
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
              conflictingIds: [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
            },
          ];
          expect(left.store.getNameConflicts()).toEqual(expected);
          expect(right.store.getNameConflicts()).toEqual(expected);
        },
      ),
      { numRuns: 100 },
    );
  });

  it.each(['\0', '\uFFFD', 'e\u0301', '😀', '𝄞'])(
    'edge: preserves valid name %j verbatim',
    (name) => {
      const sets = new Map<string, MaterializedTokenSet>([
        ['z', { id: 'z', name, tokens: new Map() }],
        ['a', { id: 'a', name, tokens: new Map() }],
      ]);
      expect(deriveNameConflicts({ sets, themes: new Map(), themeGroups: new Map() })).toEqual([
        {
          kind: 'TokenSetNameConflict',
          name,
          conflictingIds: ['a', 'z'],
        },
      ]);
    },
  );

  it('deep-freezes derived conflict records without freezing source records', () => {
    const first = {
      id: 'a',
      name: 'Same',
      tokens: new Map<TokenId, MaterializedToken>(),
    };
    const second = {
      id: 'z',
      name: 'Same',
      tokens: new Map<TokenId, MaterializedToken>(),
    };
    const conflicts = deriveNameConflicts({
      sets: new Map([
        ['a', first],
        ['z', second],
      ]),
      themes: new Map(),
      themeGroups: new Map(),
    });

    expect(Object.isFrozen(conflicts)).toBe(true);
    expect(Object.isFrozen(conflicts[0])).toBe(true);
    expect(Object.isFrozen(conflicts[0]!.conflictingIds)).toBe(true);
    expect(() => (conflicts[0]!.conflictingIds as string[]).push('changed')).toThrow();
    expect(Object.isFrozen(first)).toBe(false);
    first.name = 'Caller can still edit';
  });
});
