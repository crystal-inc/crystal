import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';
import {
  VariablePreviewStore,
  VariableStore,
  type MaterializedVariable,
  type VariableId,
} from '../../../src/variables';

const variableId = (value: string) => value as VariableId;

function numberVariable(
  id: VariableId,
  path: string,
  source: string,
): MaterializedVariable {
  return {
    id,
    setId: 'set',
    path,
    name: path,
    type: 'number',
    value: { type: 'number', source },
  };
}

function createStore(previews: VariablePreviewStore) {
  const doc = new Y.Doc();
  const store = new VariableStore(
    doc,
    doc.getMap('tokenSets'),
    doc.getMap('themes'),
    doc.getMap('themeGroups'),
    doc.getMap('activeThemes'),
    doc.getMap('tokenSetStatuses'),
    Symbol('test-origin'),
    { previewStore: previews },
  );
  store.addSet({ id: 'set', name: 'Tokens', variables: {} });
  store.setTokenSetStatus('set', 'enabled');
  return { doc, store };
}

describe('VariablePreviewStore', () => {
  it('substitutes the exact stable-ID entity before alias resolution without writing Yjs', () => {
    const previews = new VariablePreviewStore();
    const { doc, store } = createStore(previews);
    const primitiveId = variableId('primitive');
    const semanticId = variableId('semantic');
    store.setVariable(
      'set',
      primitiveId,
      numberVariable(primitiveId, 'primitive', '4'),
    );
    store.setVariable(
      'set',
      semanticId,
      numberVariable(semanticId, 'semantic', '{primitive}'),
    );
    const before = Y.encodeStateVector(doc);

    previews
      .forOwner(Symbol('scrub'))
      .set(numberVariable(primitiveId, 'primitive', '8'));

    expect(store.resolve('semantic')).toMatchObject({
      kind: 'Resolved',
      value: 8,
    });
    expect(store.getVariable(primitiveId)?.value).toEqual({
      type: 'number',
      source: '4',
    });
    expect(Y.encodeStateVector(doc)).toEqual(before);
  });

  it('isolates owners, supports excluding the current owner, and releases exactly its own values', () => {
    const previews = new VariablePreviewStore();
    const id = variableId('primitive');
    const canonical = numberVariable(id, 'primitive', '4');
    const ownerA = Symbol('a');
    const ownerB = Symbol('b');
    const a = previews.forOwner(ownerA);
    const b = previews.forOwner(ownerB);

    a.set(numberVariable(id, 'primitive', '8'));
    b.set(numberVariable(id, 'primitive', '12'));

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
    const previews = new VariablePreviewStore();
    const listener = vi.fn();
    previews.subscribe(listener);
    const owner = previews.forOwner(Symbol('batch'));
    const a = variableId('a');
    const b = variableId('b');

    owner.batch(() => {
      owner.set(numberVariable(a, 'a', '1'));
      owner.set(numberVariable(b, 'b', '2'));
      owner.set(numberVariable(a, 'a', '3'));
    });

    expect(previews.getRevision()).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]?.[0]).toEqual({
      revision: 1,
      affectedVariableIds: [a, b],
      affectedOwners: [expect.any(Symbol)],
    });
    expect(Object.isFrozen(listener.mock.calls[0]?.[0])).toBe(true);
    expect(
      Object.isFrozen(listener.mock.calls[0]?.[0].affectedVariableIds),
    ).toBe(true);
    expect(
      Object.isFrozen(listener.mock.calls[0]?.[0].affectedOwners),
    ).toBe(true);
  });

  it('reports projected same-set path conflicts and ignores previews whose canonical target was deleted', () => {
    const previews = new VariablePreviewStore();
    const { store } = createStore(previews);
    const a = variableId('a');
    const b = variableId('b');
    store.setVariable('set', a, numberVariable(a, 'a', '1'));
    store.setVariable('set', b, numberVariable(b, 'b', '2'));
    const owner = previews.forOwner(Symbol('rename'));

    owner.set(numberVariable(b, 'a', '2'));
    expect(store.resolve('a')).toEqual({
      kind: 'Conflict',
      path: 'a',
      conflictingIds: [a, b],
    });
    expect(store.getFlatContext().has('a')).toBe(false);

    expect(store.removeVariable(b).kind).toBe('Found');
    expect(store.resolve('a')).toMatchObject({ kind: 'Resolved', value: 1 });
    expect(store.resolve('b')).toMatchObject({ kind: 'Missing' });
  });

  it('removes an earlier-set winner when a later active set projects a conflict at the same path', () => {
    const previews = new VariablePreviewStore();
    const { store } = createStore(previews);
    const base = variableId('base');
    const a = variableId('a');
    const b = variableId('b');
    store.setVariable('set', base, numberVariable(base, 'a', '1'));
    store.addSet({ id: 'override', name: 'Override', variables: {} });
    store.setTokenSetStatus('override', 'enabled');
    store.setVariable('override', a, {
      ...numberVariable(a, 'a', '2'),
      setId: 'override',
    });
    store.setVariable('override', b, {
      ...numberVariable(b, 'b', '3'),
      setId: 'override',
    });

    previews
      .forOwner(Symbol('rename'))
      .set({ ...numberVariable(b, 'a', '3'), setId: 'override' });

    expect(store.resolve('a')).toMatchObject({
      kind: 'Conflict',
      conflictingIds: [a, b],
    });
    expect(store.getFlatContext().has('a')).toBe(false);
  });

  it('builds an effective resolution snapshot that excludes only the requesting owner', () => {
    const previews = new VariablePreviewStore();
    const { store } = createStore(previews);
    const id = variableId('primitive');
    const ownerA = Symbol('a');
    const ownerB = Symbol('b');
    store.setVariable('set', id, numberVariable(id, 'primitive', '4'));
    previews.forOwner(ownerA).set(numberVariable(id, 'primitive', '8'));
    previews.forOwner(ownerB).set(numberVariable(id, 'primitive', '12'));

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
    const previews = new VariablePreviewStore();
    const { store } = createStore(previews);
    const id = variableId('primitive');
    const ownerA = Symbol('a');
    const ownerB = Symbol('b');
    store.setVariable('set', id, numberVariable(id, 'primitive', '4'));
    const a = previews.forOwner(ownerA);
    previews.forOwner(ownerB).set(numberVariable(id, 'primitive', '12'));
    a.set(numberVariable(id, 'primitive', '8'));
    const withoutA = store.getResolutionSnapshot({
      excludePreviewOwner: ownerA,
    });

    a.set(numberVariable(id, 'primitive', '10'));

    expect(
      store.getResolutionSnapshot({ excludePreviewOwner: ownerA }),
    ).toBe(withoutA);
    expect(withoutA.flatContext.get('primitive')?.value).toEqual({
      type: 'number',
      source: '12',
    });
  });

  it('keys resolution snapshots by canonical store, projection, and normalized effective modes', () => {
    const previews = new VariablePreviewStore();
    const { store } = createStore(previews);
    const id = variableId('primitive');
    store.setVariable('set', id, numberVariable(id, 'primitive', '4'));
    store.addVariableMode({
      id: 'mode-a',
      group: 'theme-a',
      name: 'Default',
      selectedSets: [{ setId: 'set', status: 'enabled' }],
    });
    store.addVariableMode({
      id: 'mode-b',
      group: 'theme-b',
      name: 'Default',
      selectedSets: [{ setId: 'set', status: 'enabled' }],
    });

    const first = store.getResolutionSnapshot({
      modeOverrides: { 'collection-b': 'mode-b', 'collection-a': 'mode-a' },
    });
    const sameEffectiveContext = store.getResolutionSnapshot({
      modeOverrides: { 'collection-a': 'mode-a', 'collection-b': 'mode-b' },
    });
    expect(sameEffectiveContext).toBe(first);

    const canonicalRevision = first.revision.storeVersion;
    previews
      .forOwner(Symbol('preview'))
      .set(numberVariable(id, 'primitive', '8'));
    const projected = store.getResolutionSnapshot({
      modeOverrides: { 'collection-a': 'mode-a', 'collection-b': 'mode-b' },
    });
    expect(projected).not.toBe(first);
    expect(projected.revision).toMatchObject({
      storeVersion: canonicalRevision,
      projectionRevision: previews.getRevision(),
      scope: 'scoped',
    });
  });
});
