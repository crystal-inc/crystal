import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import {
  TokenStore,
  TOKENS_ROOT,
  TOKEN_SET_ID,
  applyPreparedTokenStoreImport,
  prepareStandardTokenStoreImport,
  prepareTokenStoreImport,
  serializeTokenStore,
  serializeTokenStoreToStandard,
  type Token,
  type TokenId,
} from '../../src/tokens';

/**
 * Tokens are flat entities: `tokens[tokenId] = { setId, path, type, value, … }`.
 * Set membership is a property, so a move is one property write — and two
 * concurrent moves of one token converge on one Set instead of leaving it in
 * two (`TokenLocationConflict`). Documents written in the legacy layout, with
 * tokens nested in `tokenSets[setId].tokens`, still open unchanged.
 */

const ORIGIN = Symbol('flat-token-layout-test');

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
      ORIGIN,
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

function mergeBoth(left: Y.Doc, right: Y.Doc, reverse: boolean): void {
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

function numberToken(
  id: string,
  setId: string,
  path: string,
  source = '1',
): Token & { readonly id: TokenId; readonly path: string } {
  return {
    id: id as TokenId,
    setId,
    path,
    name: path,
    type: 'number',
    value: { type: 'number', source },
  };
}

function colorToken(
  id: string,
  setId: string,
  path: string,
  source: string,
): Token {
  return {
    id: id as TokenId,
    setId,
    path,
    name: path,
    type: 'color',
    value: { type: 'color', source },
    description: `${path} colour`,
  };
}

/** The same token graph, built through the public API (flat layout). */
function seedThroughApi(store: TokenStore): void {
  store.addSet({
    id: 'core',
    name: 'Core',
    tokens: {
      space: numberToken('space', 'core', 'space.base', '8'),
      brand: colorToken('brand', 'core', 'color.brand', '#ff0000'),
    },
  });
  store.addSet({
    id: 'theme',
    name: 'Theme',
    tokens: {
      gap: numberToken('gap', 'theme', 'space.gap', '{space.base} * 2'),
    },
  });
}

/** The same token graph written raw in the LEGACY nested layout. */
function seedLegacyNested(ydoc: Y.Doc): void {
  const sets = ydoc.getMap<Y.Map<unknown>>('tokenSets');
  const set = (
    id: string,
    name: string,
    index: string,
    tokens: readonly Token[],
  ) => {
    const ySet = new Y.Map<unknown>();
    ySet.set('sys:id', id);
    ySet.set('sys:name', name);
    ySet.set('sys:version', 1);
    ySet.set('sys:index', index);
    const yTokens = new Y.Map<Y.Map<unknown>>();
    for (const token of tokens) {
      const yToken = new Y.Map<unknown>();
      yToken.set('path', token.path);
      yToken.set('type', token.type);
      yToken.set('value', token.value);
      if (token.description !== undefined)
        yToken.set('description', token.description);
      yTokens.set(token.id!, yToken);
    }
    ySet.set('tokens', yTokens);
    sets.set(id, ySet);
  };
  ydoc.transact(() => {
    set('core', 'Core', 'a0', [
      numberToken('space', 'core', 'space.base', '8'),
      colorToken('brand', 'core', 'color.brand', '#ff0000'),
    ]);
    set('theme', 'Theme', 'a1', [
      numberToken('gap', 'theme', 'space.gap', '{space.base} * 2'),
    ]);
  });
}

function observable(store: TokenStore) {
  return {
    order: store.getSetOrder(),
    sets: [...store.getSets()].map(([id, set]) => ({
      id,
      name: set.name,
      tokens: [...set.tokens].map(([tokenId, token]) => ({
        tokenId,
        ...token,
      })),
    })),
    locations: ['space', 'brand', 'gap'].map((id) =>
      store.getTokenLocation(id as TokenId),
    ),
    gap: store.resolve('space.gap'),
    nameConflicts: store.getNameConflicts(),
    locationConflicts: store.getTokenLocationConflicts(),
    native: serializeTokenStore(store),
    standard: serializeTokenStoreToStandard(store),
  };
}

describe('flat token layout — moves are property writes', () => {
  it.each([false, true])(
    'concurrent moves of one token to two sets end in exactly one set (reverse merge: %s)',
    (reverse) => {
      const baseline = openStore();
      baseline.store.addSet({
        id: 'source',
        name: 'Source',
        tokens: { moving: numberToken('moving', 'source', 'moving') },
      });
      baseline.store.addSet({ id: 'left', name: 'Left', tokens: {} });
      baseline.store.addSet({ id: 'right', name: 'Right', tokens: {} });
      const left = fork(baseline.ydoc);
      const right = fork(baseline.ydoc);
      const tokenId = 'moving' as TokenId;

      expect(
        left.store.moveToken({
          tokenId,
          expectedSource: { setId: 'source', path: 'moving' },
          destination: { setId: 'left', path: 'moved.left' },
        }).ok,
      ).toBe(true);
      expect(
        right.store.moveToken({
          tokenId,
          expectedSource: { setId: 'source', path: 'moving' },
          destination: { setId: 'right', path: 'moved.right' },
        }).ok,
      ).toBe(true);

      mergeBoth(left.ydoc, right.ydoc, reverse);

      for (const { store } of [left, right]) {
        const location = store.getTokenLocation(tokenId);
        expect(location.kind).toBe('Found');
        expect(store.getTokenLocationConflicts()).toEqual([]);
        const holders = ['source', 'left', 'right'].filter((setId) =>
          store.getSet(setId)!.tokens.has(tokenId),
        );
        expect(holders).toHaveLength(1);
        expect(['left', 'right']).toContain(holders[0]);
      }
      expect(left.store.getTokenLocation(tokenId)).toEqual(
        right.store.getTokenLocation(tokenId),
      );
      expect(serializeTokenStore(left.store)).toEqual(
        serializeTokenStore(right.store),
      );
    },
  );

  it.each([false, true])(
    'concurrent moves of a LEGACY nested token also end in exactly one set (reverse merge: %s)',
    (reverse) => {
      const baseline = new Y.Doc();
      seedLegacyNested(baseline);
      const left = fork(baseline);
      const right = fork(baseline);
      const tokenId = 'space' as TokenId;

      left.store.moveToken({
        tokenId,
        expectedSource: { setId: 'core', path: 'space.base' },
        destination: { setId: 'theme', path: 'space.left' },
      });
      right.store.moveToken({
        tokenId,
        expectedSource: { setId: 'core', path: 'space.base' },
        destination: { setId: 'theme', path: 'space.right' },
      });
      mergeBoth(left.ydoc, right.ydoc, reverse);

      for (const { store } of [left, right]) {
        expect(store.getTokenLocation(tokenId).kind).toBe('Found');
        expect(store.getTokenLocationConflicts()).toEqual([]);
        expect(store.getSet('core')!.tokens.has(tokenId)).toBe(false);
      }
      expect(serializeTokenStore(left.store)).toEqual(
        serializeTokenStore(right.store),
      );
    },
  );

  it('a move rewrites the flat record in place and keeps every other field', () => {
    const { ydoc, store } = openStore();
    seedThroughApi(store);
    const yTokens = ydoc.getMap<Y.Map<unknown>>(TOKENS_ROOT);
    const record = yTokens.get('brand')!;
    const listener = vi.fn();
    store.subscribe(listener);

    const result = store.moveToken({
      tokenId: 'brand' as TokenId,
      expectedSource: { setId: 'core', path: 'color.brand' },
      destination: { setId: 'theme', path: 'color.primary' },
    });

    expect(result).toEqual({
      ok: true,
      location: { setId: 'theme', path: 'color.primary' },
    });
    expect(yTokens.get('brand')).toBe(record);
    expect(record.get(TOKEN_SET_ID)).toBe('theme');
    expect(store.getSet('core')!.tokens.has('brand' as TokenId)).toBe(false);
    expect(store.getToken('brand' as TokenId)).toMatchObject({
      setId: 'theme',
      path: 'color.primary',
      description: 'color.brand colour',
      value: { type: 'color', source: '#ff0000' },
    });
    expect(listener).toHaveBeenCalledOnce();
    expect(listener.mock.calls[0]![0].tokenChanges).toEqual([
      expect.objectContaining({
        kind: 'changed',
        tokenId: 'brand',
        previousSetId: 'core',
        setId: 'theme',
        path: 'color.primary',
      }),
    ]);
  });

  it('moving a legacy nested token converts it into a flat record', () => {
    const ydoc = new Y.Doc();
    seedLegacyNested(ydoc);
    const { store } = openStore(ydoc);
    const nested = ydoc
      .getMap<Y.Map<unknown>>('tokenSets')
      .get('core')!
      .get('tokens') as Y.Map<Y.Map<unknown>>;

    store.moveToken({
      tokenId: 'space' as TokenId,
      expectedSource: { setId: 'core', path: 'space.base' },
      destination: { setId: 'theme', path: 'space.base' },
    });

    expect(nested.has('space')).toBe(false);
    expect(
      ydoc.getMap<Y.Map<unknown>>(TOKENS_ROOT).get('space')?.get(TOKEN_SET_ID),
    ).toBe('theme');
    expect(store.getTokenLocation('space' as TokenId)).toMatchObject({
      kind: 'Found',
      location: { setId: 'theme', path: 'space.base' },
    });
    expect(store.resolve('space.gap')).toEqual(
      openStore(fork(ydoc).ydoc).store.resolve('space.gap'),
    );
  });
});

describe('flat token layout — legacy nested documents', () => {
  it('a legacy nested document reads exactly like the same graph written flat', () => {
    const legacy = new Y.Doc();
    seedLegacyNested(legacy);
    const flat = openStore();
    seedThroughApi(flat.store);

    expect(observable(openStore(legacy).store)).toEqual(observable(flat.store));
  });

  it('opening a legacy document writes nothing', () => {
    const legacy = new Y.Doc();
    seedLegacyNested(legacy);
    const before = Y.encodeStateVector(legacy);
    const updates = vi.fn();
    legacy.on('update', updates);

    openStore(legacy);

    expect(updates).not.toHaveBeenCalled();
    expect(Y.encodeStateVector(legacy)).toEqual(before);
  });

  it('edits a legacy nested token in place and keeps it nested', () => {
    const ydoc = new Y.Doc();
    seedLegacyNested(ydoc);
    const { store } = openStore(ydoc);
    const nested = ydoc
      .getMap<Y.Map<unknown>>('tokenSets')
      .get('core')!
      .get('tokens') as Y.Map<Y.Map<unknown>>;

    expect(
      store.setToken(
        'core',
        'space' as TokenId,
        numberToken('space', 'core', 'space.base', '4'),
      ).ok,
    ).toBe(true);
    expect(
      store.renameToken('space' as TokenId, 'space.base', 'space.unit').ok,
    ).toBe(true);

    expect(nested.get('space')?.get('path')).toBe('space.unit');
    expect(ydoc.getMap(TOKENS_ROOT).has('space')).toBe(false);
    expect(store.getToken('space' as TokenId)).toMatchObject({
      path: 'space.unit',
      value: { type: 'number', source: '4' },
    });
  });

  it('a new token in a legacy set is created flat', () => {
    const ydoc = new Y.Doc();
    seedLegacyNested(ydoc);
    const { store } = openStore(ydoc);

    store.setToken(
      'core',
      'fresh' as TokenId,
      numberToken('fresh', 'core', 'fresh'),
    );

    expect(
      ydoc.getMap<Y.Map<unknown>>(TOKENS_ROOT).get('fresh')?.get(TOKEN_SET_ID),
    ).toBe('core');
    expect([...store.getSet('core')!.tokens.keys()]).toEqual([
      'space',
      'brand',
      'fresh',
    ]);
  });
});

describe('flat token layout — codecs and set lifecycle', () => {
  it.each(['legacy', 'flat'] as const)(
    'native and standard codecs round-trip a %s document unchanged',
    (layout) => {
      const source = openStore();
      if (layout === 'legacy') {
        seedLegacyNested(source.ydoc);
      } else {
        seedThroughApi(source.store);
      }
      const native = serializeTokenStore(source.store);
      const standard = serializeTokenStoreToStandard(source.store);

      const nativeTarget = openStore().store;
      const preparedNative = prepareTokenStoreImport(
        nativeTarget,
        native,
        'replace',
      );
      if (!preparedNative.ok) throw new Error('native import refused');
      expect(
        applyPreparedTokenStoreImport(nativeTarget, preparedNative.value).ok,
      ).toBe(true);
      expect(serializeTokenStore(nativeTarget)).toEqual(native);

      const standardTarget = openStore().store;
      const preparedStandard = prepareStandardTokenStoreImport(
        standardTarget,
        standard,
        'replace',
      );
      if (!preparedStandard.ok) throw new Error('standard import refused');
      expect(
        applyPreparedTokenStoreImport(standardTarget, preparedStandard.value)
          .ok,
      ).toBe(true);
      expect(serializeTokenStoreToStandard(standardTarget)).toEqual(standard);
    },
  );

  it('creating a set with tokens notifies once, with the set and its tokens together', () => {
    const { store } = openStore();
    const seen: Array<{ readonly sets: number; readonly tokens: number }> = [];
    store.subscribe(() => {
      seen.push({
        sets: store.getSets().size,
        tokens: store.getSet('core')?.tokens.size ?? 0,
      });
    });

    seedThroughApi(store);

    expect(seen).toEqual([
      { sets: 1, tokens: 2 },
      { sets: 2, tokens: 2 },
    ]);
  });

  it('removing a set removes its flat tokens, and Undo restores both', () => {
    const { ydoc, store } = openStore();
    seedThroughApi(store);
    const undo = new Y.UndoManager(
      [
        ydoc.getMap('tokenSets'),
        ydoc.getMap(TOKENS_ROOT),
        ydoc.getMap('themes'),
        ydoc.getMap('tokenSetStatuses'),
      ],
      { trackedOrigins: new Set([ORIGIN]) },
    );

    store.removeSet('core');
    expect(store.getSet('core')).toBeUndefined();
    expect(ydoc.getMap(TOKENS_ROOT).has('space')).toBe(false);
    expect(store.getTokenLocation('space' as TokenId).kind).toBe('Missing');

    undo.undo();
    expect([...store.getSet('core')!.tokens.keys()]).toEqual([
      'space',
      'brand',
    ]);
    expect(store.resolve('space.gap')).toMatchObject({ kind: 'Resolved' });
  });

  it('a token written into a concurrently removed set stays invisible and is not inherited', () => {
    const baseline = openStore();
    seedThroughApi(baseline.store);
    const remover = fork(baseline.ydoc);
    const writer = fork(baseline.ydoc);

    remover.store.removeSet('theme');
    writer.store.setToken(
      'theme',
      'late' as TokenId,
      numberToken('late', 'theme', 'late'),
    );
    mergeBoth(remover.ydoc, writer.ydoc, false);

    for (const { store } of [remover, writer]) {
      expect(store.getSet('theme')).toBeUndefined();
      expect(store.getTokenLocation('late' as TokenId).kind).toBe('Missing');
      expect(store.getFlatContext().has('late')).toBe(false);
    }

    remover.store.addSet({ id: 'theme', name: 'Theme again', tokens: {} });
    expect(remover.store.getSet('theme')!.tokens.size).toBe(0);
    expect(remover.ydoc.getMap(TOKENS_ROOT).has('late')).toBe(false);
  });
});
