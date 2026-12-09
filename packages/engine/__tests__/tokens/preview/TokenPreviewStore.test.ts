import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';
import {
  TokenPreviewStore,
  TokenStore,
  type MaterializedToken,
  type TokenId,
} from '../../../src/tokens';

const tokenId = (value: string) => value as TokenId;

function numberToken(
  id: TokenId,
  path: string,
  source: string,
): MaterializedToken {
  return {
    id,
    setId: 'set',
    path,
    name: path,
    type: 'number',
    value: { type: 'number', source },
  };
}

function createStore(previews: TokenPreviewStore) {
  const doc = new Y.Doc();
  const store = new TokenStore(
    doc,
    doc.getMap('tokenSets'),
    doc.getMap('themes'),
    doc.getMap('themeGroups'),
    doc.getMap('activeThemes'),
    doc.getMap('tokenSetStatuses'),
    Symbol('test-origin'),
    { previewStore: previews },
  );
  store.addSet({ id: 'set', name: 'Tokens', tokens: {} });
  store.setTokenSetStatus('set', 'enabled');
  return { doc, store };
}

describe('TokenPreviewStore', () => {
  it('reuses independent canonical reads across drafts and replaces them on canonical edits', () => {
    const previews = new TokenPreviewStore();
    const { store, doc } = createStore(previews);
    const id = tokenId('size');
    store.setToken('set', id, numberToken(id, 'size', '4'));
    const read = () =>
      store.getResolutionSnapshot({ previewSelection: { kind: 'canonical' } });
    const original = read();
    previews.forOwner(Symbol('gesture')).set(numberToken(id, 'size', '9'));
    expect(read()).toBe(original);
    store.setToken('set', id, numberToken(id, 'size', '8'));
    expect(read()).not.toBe(original);
    expect(read().flatContext.get('size')?.value).toEqual({
      type: 'number',
      source: '8',
    });
    store.destroy();
    doc.destroy();
  });

  it('resolves canonical or only one owner without admitting another owner dependency', () => {
    const previews = new TokenPreviewStore();
    const { store } = createStore(previews);
    const primitive = tokenId('primitive');
    const semantic = tokenId('semantic');
    store.setToken('set', primitive, numberToken(primitive, 'primitive', '4'));
    store.setToken(
      'set',
      semantic,
      numberToken(semantic, 'semantic', '{primitive} * 2'),
    );
    const own = Symbol('own');
    previews
      .forOwner(own)
      .set(numberToken(semantic, 'semantic', '{primitive} * 3'));
    previews
      .forOwner(Symbol('private'))
      .set(numberToken(primitive, 'primitive', '100'));
    const canonical = store.getResolutionSnapshot({
      previewSelection: { kind: 'canonical' },
    });
    const authored = store.getResolutionSnapshot({
      previewSelection: { kind: 'owner', owner: own },
    });
    expect(canonical.flatContext.get('primitive')?.value).toEqual({
      type: 'number',
      source: '4',
    });
    expect(canonical.flatContext.get('semantic')?.value).toEqual({
      type: 'number',
      source: '{primitive} * 2',
    });
    expect(authored.flatContext.get('primitive')?.value).toEqual({
      type: 'number',
      source: '4',
    });
    expect(authored.flatContext.get('semantic')?.value).toEqual({
      type: 'number',
      source: '{primitive} * 3',
    });
    previews.forOwner(own).clear();
    expect(
      store
        .getResolutionSnapshot({
          previewSelection: { kind: 'owner', owner: own },
        })
        .flatContext.get('semantic')?.value,
    ).toEqual({ type: 'number', source: '{primitive} * 2' });
    store.destroy();
  });

  it('keeps owner snapshot revisions stable when a different private draft changes', () => {
    const previews = new TokenPreviewStore();
    const { store } = createStore(previews);
    const id = tokenId('primitive');
    store.setToken('set', id, numberToken(id, 'primitive', '4'));
    const own = Symbol('own');
    const other = Symbol('other');
    previews.forOwner(own).set(numberToken(id, 'primitive', '8'));
    const before = store.getResolutionSnapshot({
      previewSelection: { kind: 'owner', owner: own },
    });
    previews.forOwner(other).set(numberToken(id, 'primitive', '900'));
    const after = store.getResolutionSnapshot({
      previewSelection: { kind: 'owner', owner: own },
    });
    expect(after.revision).toEqual(before.revision);
    expect(after.flatContext.get('primitive')?.value).toEqual({
      type: 'number',
      source: '8',
    });
    store.destroy();
  });

  it('selects the same owner for dependency closure and rejects ambiguous resolution selections', () => {
    const previews = new TokenPreviewStore();
    const { store } = createStore(previews);
    const primitive = tokenId('primitive');
    const semantic = tokenId('semantic');
    const unrelated = tokenId('unrelated');
    store.setToken('set', primitive, numberToken(primitive, 'primitive', '4'));
    store.setToken(
      'set',
      semantic,
      numberToken(semantic, 'semantic', '{primitive}'),
    );
    store.setToken('set', unrelated, numberToken(unrelated, 'unrelated', '5'));
    const own = Symbol('own');
    previews
      .forOwner(Symbol('private'))
      .set(numberToken(unrelated, 'unrelated', '{primitive}'));
    expect(
      store.getAffectedTokenPaths(['primitive'], {
        previewSelection: { kind: 'owner', owner: own },
      }),
    ).toEqual(['primitive', 'semantic']);
    expect(
      store.getAffectedTokenPaths(['primitive'], {
        previewSelection: { kind: 'canonical' },
      }),
    ).toEqual(['primitive', 'semantic']);
    expect(() =>
      store.getResolutionSnapshot({
        previewSelection: { kind: 'canonical' },
        excludePreviewOwner: own,
      }),
    ).toThrow(/mutually exclusive/);
    store.destroy();
  });

  it('substitutes the exact stable-ID entity before alias resolution without writing Yjs', () => {
    const previews = new TokenPreviewStore();
    const { doc, store } = createStore(previews);
    const primitiveId = tokenId('primitive');
    const semanticId = tokenId('semantic');
    store.setToken(
      'set',
      primitiveId,
      numberToken(primitiveId, 'primitive', '4'),
    );
    store.setToken(
      'set',
      semanticId,
      numberToken(semanticId, 'semantic', '{primitive}'),
    );
    const before = Y.encodeStateVector(doc);

    previews
      .forOwner(Symbol('scrub'))
      .set(numberToken(primitiveId, 'primitive', '8'));

    expect(store.resolve('semantic')).toMatchObject({
      kind: 'Resolved',
      value: 8,
    });
    expect(store.getToken(primitiveId)?.value).toEqual({
      type: 'number',
      source: '4',
    });
    expect(Y.encodeStateVector(doc)).toEqual(before);
  });

  it('isolates owners, supports excluding the current owner, and releases exactly its own values', () => {
    const previews = new TokenPreviewStore();
    const id = tokenId('primitive');
    const canonical = numberToken(id, 'primitive', '4');
    const ownerA = Symbol('a');
    const ownerB = Symbol('b');
    const a = previews.forOwner(ownerA);
    const b = previews.forOwner(ownerB);

    a.set(numberToken(id, 'primitive', '8'));
    b.set(numberToken(id, 'primitive', '12'));

    expect(previews.getEffective(canonical)?.value).toEqual({
      type: 'number',
      source: '12',
    });
    expect(previews.getEffective(canonical, ownerB)?.value).toEqual({
      type: 'number',
      source: '8',
    });
    b.clear();
    expect(previews.getEffective(canonical)?.value).toEqual({
      type: 'number',
      source: '8',
    });
    a.clear();
    expect(previews.getEffective(canonical)).toBe(canonical);
  });

  it('increments projection revision and emits immutable affected IDs once per logical batch', () => {
    const previews = new TokenPreviewStore();
    const listener = vi.fn();
    previews.subscribe(listener);
    const owner = previews.forOwner(Symbol('batch'));
    const a = tokenId('a');
    const b = tokenId('b');

    owner.batch(() => {
      owner.set(numberToken(a, 'a', '1'));
      owner.set(numberToken(b, 'b', '2'));
      owner.set(numberToken(a, 'a', '3'));
    });

    expect(previews.getRevision()).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]?.[0]).toEqual({
      revision: 1,
      affectedTokenIds: [a, b],
      affectedOwners: [expect.any(Symbol)],
    });
    expect(Object.isFrozen(listener.mock.calls[0]?.[0])).toBe(true);
    expect(Object.isFrozen(listener.mock.calls[0]?.[0].affectedTokenIds)).toBe(
      true,
    );
    expect(Object.isFrozen(listener.mock.calls[0]?.[0].affectedOwners)).toBe(
      true,
    );
  });

  it('reports projected same-set path conflicts and ignores previews whose canonical target was deleted', () => {
    const previews = new TokenPreviewStore();
    const { store } = createStore(previews);
    const a = tokenId('a');
    const b = tokenId('b');
    store.setToken('set', a, numberToken(a, 'a', '1'));
    store.setToken('set', b, numberToken(b, 'b', '2'));
    const owner = previews.forOwner(Symbol('rename'));

    owner.set(numberToken(b, 'a', '2'));
    expect(store.resolve('a')).toEqual({
      kind: 'Conflict',
      path: 'a',
      conflictingIds: [a, b],
    });
    expect(store.getFlatContext().has('a')).toBe(false);

    expect(store.removeToken(b).kind).toBe('Found');
    expect(store.resolve('a')).toMatchObject({ kind: 'Resolved', value: 1 });
    expect(store.resolve('b')).toMatchObject({ kind: 'Missing' });
  });

  it('removes an earlier-set winner when a later active set projects a conflict at the same path', () => {
    const previews = new TokenPreviewStore();
    const { store } = createStore(previews);
    const base = tokenId('base');
    const a = tokenId('a');
    const b = tokenId('b');
    store.setToken('set', base, numberToken(base, 'a', '1'));
    store.addSet({ id: 'override', name: 'Override', tokens: {} });
    store.setTokenSetStatus('override', 'enabled');
    store.setToken('override', a, {
      ...numberToken(a, 'a', '2'),
      setId: 'override',
    });
    store.setToken('override', b, {
      ...numberToken(b, 'b', '3'),
      setId: 'override',
    });

    previews
      .forOwner(Symbol('rename'))
      .set({ ...numberToken(b, 'a', '3'), setId: 'override' });

    expect(store.resolve('a')).toMatchObject({
      kind: 'Conflict',
      conflictingIds: [a, b],
    });
    expect(store.getFlatContext().has('a')).toBe(false);
  });

  it('builds an effective resolution snapshot that excludes only the requesting owner', () => {
    const previews = new TokenPreviewStore();
    const { store } = createStore(previews);
    const id = tokenId('primitive');
    const ownerA = Symbol('a');
    const ownerB = Symbol('b');
    store.setToken('set', id, numberToken(id, 'primitive', '4'));
    previews.forOwner(ownerA).set(numberToken(id, 'primitive', '8'));
    previews.forOwner(ownerB).set(numberToken(id, 'primitive', '12'));

    const withoutB = store.getResolutionSnapshot({
      excludePreviewOwner: ownerB,
    });
    expect(withoutB.flatContext.get('primitive')?.value).toEqual({
      type: 'number',
      source: '8',
    });
    expect(store.getResolutionSnapshot({ excludePreviewOwner: ownerB })).toBe(
      withoutB,
    );
    expect(
      store
        .getResolutionSnapshot({ excludePreviewOwner: ownerA })
        .flatContext.get('primitive')?.value,
    ).toEqual({ type: 'number', source: '12' });
  });

  it('retains an owner-excluded snapshot when only that owner changes', () => {
    const previews = new TokenPreviewStore();
    const { store } = createStore(previews);
    const id = tokenId('primitive');
    const ownerA = Symbol('a');
    const ownerB = Symbol('b');
    store.setToken('set', id, numberToken(id, 'primitive', '4'));
    const a = previews.forOwner(ownerA);
    previews.forOwner(ownerB).set(numberToken(id, 'primitive', '12'));
    a.set(numberToken(id, 'primitive', '8'));
    const withoutA = store.getResolutionSnapshot({
      excludePreviewOwner: ownerA,
    });

    a.set(numberToken(id, 'primitive', '10'));

    expect(store.getResolutionSnapshot({ excludePreviewOwner: ownerA })).toBe(
      withoutA,
    );
    expect(withoutA.flatContext.get('primitive')?.value).toEqual({
      type: 'number',
      source: '12',
    });
  });

  it('keys resolution snapshots by canonical store, projection, and normalized effective modes', () => {
    const previews = new TokenPreviewStore();
    const { store } = createStore(previews);
    const id = tokenId('primitive');
    store.setToken('set', id, numberToken(id, 'primitive', '4'));
    store.addTokenTheme({
      id: 'mode-a',
      groupId: 'theme-a',
      name: 'Default',
      sets: [{ setId: 'set', status: 'enabled' }],
    });
    store.addTokenTheme({
      id: 'mode-b',
      groupId: 'theme-b',
      name: 'Default',
      sets: [{ setId: 'set', status: 'enabled' }],
    });

    const first = store.getResolutionSnapshot({
      themeOverrides: { 'collection-b': 'mode-b', 'collection-a': 'mode-a' },
    });
    const sameEffectiveContext = store.getResolutionSnapshot({
      themeOverrides: { 'collection-a': 'mode-a', 'collection-b': 'mode-b' },
    });
    expect(sameEffectiveContext).toBe(first);

    const canonicalRevision = first.revision.storeVersion;
    previews.forOwner(Symbol('preview')).set(numberToken(id, 'primitive', '8'));
    const projected = store.getResolutionSnapshot({
      themeOverrides: { 'collection-a': 'mode-a', 'collection-b': 'mode-b' },
    });
    expect(projected).not.toBe(first);
    expect(projected.revision).toMatchObject({
      storeVersion: canonicalRevision,
      projectionRevision: previews.getRevision(),
      scope: 'scoped',
    });
  });
});
