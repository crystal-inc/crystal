import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import {
  VariableStore,
  deriveNameConflicts,
  parseVariableId,
  type Variable,
  type MaterializedVariable,
  type MaterializedVariableSet,
  type VariableCollection,
  type VariableConflictSource,
  type VariableId,
  type VariableMode,
} from '../../src/variables';
import {
  applyPreparedTokenStoreImport,
  prepareTokenStoreImport,
  serializeTokenStore,
} from '@repo/engine/tokens';
import { NameOwnershipIndex } from '../../src/variables/NameOwnershipIndex';

const NUMBER_VARIABLE: Variable = {
  name: 'value',
  type: 'number',
  value: { type: 'number', source: '1' },
};

function variableMap(
  variables: Readonly<Record<string, MaterializedVariable>>,
): ReadonlyMap<VariableId, MaterializedVariable> {
  return new Map(Object.entries(variables).map(([id, variable]) => [id as VariableId, variable]));
}

function openStore(
  ydoc = new Y.Doc(),
  onVariableStoreWork?: (stats: { readonly flatVariablesVisited: number }) => void,
): {
  readonly ydoc: Y.Doc;
  readonly store: VariableStore;
} {
  return {
    ydoc,
    store: new VariableStore(
      ydoc,
      ydoc.getMap<Y.Map<unknown>>('tokenSets'),
      ydoc.getMap<Y.Map<unknown>>('themes'),
      ydoc.getMap<Y.Map<unknown>>('themeGroups'),
      ydoc.getMap<string>('activeThemes'),
      ydoc.getMap<string>('tokenSetStatuses'),
      Symbol('conflicts-test'),
      { onVariableStoreWork },
    ),
  };
}

function fork(
  source: Y.Doc,
  onVariableStoreWork?: (stats: { readonly flatVariablesVisited: number }) => void,
): {
  readonly ydoc: Y.Doc;
  readonly store: VariableStore;
} {
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source));
  return openStore(ydoc, onVariableStoreWork);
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

function variableId(raw: string): VariableId {
  return parseVariableId(raw);
}

function addVariable(store: VariableStore, setId: string, rawId: string, path: string): VariableId {
  const id = variableId(rawId);
  const result = store.setVariable(setId, id, {
    ...NUMBER_VARIABLE,
    id,
    setId,
    path,
    name: path,
  });
  if (!result.ok) throw new Error(`test setup failed: ${result.reason}`);
  return id;
}

describe('local variable name uniqueness', () => {
  it('rejects same-name create and rename with the canonical tag and sorted stable IDs', () => {
    const { store } = openStore();
    expect(store.addSet({ id: 'set', name: 'Tokens', variables: {} }).ok).toBe(true);
    const occupied = addVariable(store, 'set', 'var-z', 'color.primary');
    const movable = addVariable(store, 'set', 'var-a', 'color.secondary');

    expect(
      store.setVariable('set', variableId('var-new'), {
        ...NUMBER_VARIABLE,
        id: variableId('var-new'),
        setId: 'set',
        path: 'color.primary',
        name: 'color.primary',
      }),
    ).toEqual({
      ok: false,
      reason: 'VariableNameConflict',
      conflictingIds: [occupied],
    });
    expect(store.renameVariable(movable, 'color.secondary', 'color.primary')).toEqual({
      ok: false,
      reason: 'VariableNameConflict',
      conflictingIds: [occupied],
    });
    expect(store.getVariable(movable)?.path).toBe('color.secondary');
  });

  it('preflights batch swaps, vacated destinations, and final collisions atomically', () => {
    const { store } = openStore();
    store.addSet({ id: 'set', name: 'Tokens', variables: {} });
    const a = addVariable(store, 'set', 'var-a', 'group.a');
    const b = addVariable(store, 'set', 'var-b', 'group.b');
    const blocker = addVariable(store, 'set', 'var-blocker', 'next.blocked');

    expect(
      store.renameVariablesBatch('set', [
        { variableId: a, expectedPath: 'group.a', newPath: 'group.b' },
        { variableId: b, expectedPath: 'group.b', newPath: 'group.a' },
      ]),
    ).toEqual({ ok: true });

    const rejected = store.renameVariablesBatch('set', [
      { variableId: a, expectedPath: 'group.b', newPath: 'next.free' },
      { variableId: b, expectedPath: 'group.a', newPath: 'next.blocked' },
    ]);
    expect(rejected).toEqual({
      ok: false,
      reason: 'VariableNameConflict',
      conflictingIds: [blocker],
    });
    expect(store.getVariable(a)?.path).toBe('group.b');
    expect(store.getVariable(b)?.path).toBe('group.a');

    expect(
      store.renameVariablesBatch('set', [
        { variableId: a, expectedPath: 'group.b', newPath: 'same.final' },
        { variableId: b, expectedPath: 'group.a', newPath: 'same.final' },
      ]),
    ).toEqual({
      ok: false,
      reason: 'VariableNameConflict',
      conflictingIds: [a, b],
    });
    expect(store.getVariable(a)?.path).toBe('group.b');
    expect(store.getVariable(b)?.path).toBe('group.a');
  });

  it('keeps move and duplicate destination collisions atomic', () => {
    const { store } = openStore();
    store.addSet({ id: 'source', name: 'Source', variables: {} });
    store.addSet({ id: 'destination', name: 'Destination', variables: {} });
    const source = addVariable(store, 'source', 'var-source', 'source.path');
    const occupied = addVariable(store, 'destination', 'var-occupied', 'taken.path');

    expect(
      store.moveVariable({
        variableId: source,
        expectedSource: { setId: 'source', path: 'source.path' },
        destination: { setId: 'destination', path: 'taken.path' },
      }),
    ).toEqual({
      ok: false,
      reason: 'VariableNameConflict',
      conflictingIds: [occupied],
    });
    expect(
      store.duplicateVariableAsNew({
        variableId: source,
        destination: { setId: 'destination', path: 'taken.path' },
      }),
    ).toEqual({
      ok: false,
      reason: 'VariableNameConflict',
      conflictingIds: [occupied],
    });
    expect(store.getVariableLocation(source)).toEqual({
      kind: 'Found',
      variableId: source,
      location: { setId: 'source', path: 'source.path' },
    });
  });

  it('preflights every batch duplicate destination and persists zero copies on a late conflict', () => {
    const { store } = openStore();
    store.addSet({ id: 'source', name: 'Source', variables: {} });
    store.addSet({ id: 'destination', name: 'Destination', variables: {} });
    const a = addVariable(store, 'source', 'var-a', 'group.a');
    const b = addVariable(store, 'source', 'var-b', 'group.b');
    const blocker = addVariable(store, 'destination', 'var-blocker', 'copy.b');

    const result = store.duplicateVariablesBatch([
      { variableId: a, destination: { setId: 'destination', path: 'copy.a' } },
      { variableId: b, destination: { setId: 'destination', path: 'copy.b' } },
    ]);

    expect(result).toEqual({
      ok: false,
      reason: 'VariableNameConflict',
      conflictingIds: [blocker],
    });
    expect(store.getVariableAtPath('destination', 'copy.a').kind).toBe('Missing');
    expect(store.getVariableAtPath('destination', 'copy.b')).toEqual({
      kind: 'Found',
      setId: 'destination',
      path: 'copy.b',
      variableId: blocker,
    });
  });

  it('rejects duplicate planned paths from remote same-path sources in either input order', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Tokens', variables: {} });
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    const a = addVariable(left.store, 'set', 'var-a', 'group.same');
    const z = addVariable(right.store, 'set', 'var-z', 'group.same');
    mergeBoth(left.ydoc, right.ydoc);

    for (const sources of [
      [a, z],
      [z, a],
    ]) {
      const result = left.store.duplicateVariablesBatch(
        sources.map((variableId) => ({
          variableId,
          destination: { setId: 'set', path: 'copy.same' },
        })),
      );
      expect(result.ok).toBe(false);
      if (result.ok || result.reason !== 'VariableNameConflict') {
        throw new Error('expected VariableNameConflict');
      }
      expect(result.conflictingIds).toEqual([...result.conflictingIds].sort());
      expect(result.conflictingIds).toHaveLength(2);
      expect(left.store.getVariableAtPath('set', 'copy.same').kind).toBe('Missing');
    }
  });
});

describe('remote variable identity conflicts', () => {
  it('invalidates every cached old and new path when a duplicate ID appears and clears', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'left-set', name: 'Left', variables: {} });
    baseline.store.addSet({ id: 'right-set', name: 'Right', variables: {} });
    const leftWork = vi.fn();
    const left = fork(baseline.ydoc, leftWork);
    const right = fork(baseline.ydoc);
    const sharedId = addVariable(left.store, 'left-set', 'shared-id', 'left.path');
    addVariable(right.store, 'right-set', 'shared-id', 'right.path');

    expect(left.store.getFlatContext().has('left.path')).toBe(true);
    expect(right.store.getFlatContext().has('right.path')).toBe(true);
    leftWork.mockClear();
    mergeBoth(left.ydoc, right.ydoc);

    expect(left.store.getVariableLocation(sharedId).kind).toBe('VariableLocationConflict');
    expect(left.store.getFlatContext().has('left.path')).toBe(false);
    expect(left.store.getFlatContext().has('right.path')).toBe(false);
    expect(leftWork).toHaveBeenLastCalledWith(expect.objectContaining({ flatVariablesVisited: 4 }));

    const rightVariables = right.ydoc
      .getMap<Y.Map<unknown>>('tokenSets')
      .get('right-set')!
      .get('tokens') as Y.Map<Y.Map<unknown>>;
    rightVariables.delete(sharedId);
    leftWork.mockClear();
    mergeBoth(left.ydoc, right.ydoc);

    expect(left.store.getVariableLocation(sharedId)).toMatchObject({
      kind: 'Found',
      location: { setId: 'left-set', path: 'left.path' },
    });
    expect(left.store.getFlatContext().has('left.path')).toBe(true);
    expect(left.store.getFlatContext().has('right.path')).toBe(false);
    expect(leftWork).toHaveBeenLastCalledWith(expect.objectContaining({ flatVariablesVisited: 4 }));
  });
});

describe('local set, collection, and mode name uniqueness', () => {
  it('rejects set create and rename collisions', () => {
    const { store } = openStore();
    store.addSet({ id: 'set-z', name: 'Tokens', variables: {} });
    store.addSet({ id: 'set-a', name: 'Other', variables: {} });

    expect(store.addSet({ id: 'set-new', name: 'Tokens', variables: {} })).toEqual({
      ok: false,
      reason: 'VariableSetNameConflict',
      conflictingIds: ['set-z'],
    });
    expect(store.updateSet('set-a', { name: 'Tokens' })).toEqual({
      ok: false,
      reason: 'VariableSetNameConflict',
      conflictingIds: ['set-z'],
    });
    expect(store.getSet('set-a')?.name).toBe('Other');
  });

  it('rejects collection collisions and mode collisions only within the same group', () => {
    const { store } = openStore();
    store.addVariableCollection({
      id: 'collection-z',
      name: 'Theme',
      modeIds: [],
    });
    expect(
      store.addVariableCollection({
        id: 'collection-a',
        name: 'Theme',
        modeIds: [],
      }),
    ).toEqual({
      ok: false,
      reason: 'VariableCollectionNameConflict',
      conflictingIds: ['collection-z'],
    });

    store.addVariableMode({
      id: 'mode-z',
      name: 'Dark',
      groupId: 'Theme',
      sets: [],
    });
    expect(
      store.addVariableMode({
        id: 'mode-a',
        name: 'Dark',
        groupId: 'Theme',
        sets: [],
      }),
    ).toEqual({
      ok: false,
      reason: 'VariableModeNameConflict',
      conflictingIds: ['mode-z'],
    });
    expect(
      store.addVariableMode({
        id: 'mode-other',
        name: 'Dark',
        groupId: 'Density',
        sets: [],
      }).ok,
    ).toBe(true);
    expect(store.updateVariableMode('mode-other', { groupId: 'Theme' })).toEqual({
      ok: false,
      reason: 'VariableModeNameConflict',
      conflictingIds: ['mode-z'],
    });
    expect(store.getVariableMode('mode-other')).toMatchObject({
      groupId: 'Density',
      name: 'Dark',
    });
  });

  /**
   * The other half of id-scoped Theme names: inside ONE Group they still
   * collide. Without this, "different Groups do not collide" could be passing
   * because nothing collides anywhere.
   */
  it('scopes Theme name uniqueness to the Group ID, not the Group name', () => {
    const { store } = openStore();
    store.addVariableCollection({ id: 'scheme', name: 'Scheme', modeIds: [] });
    store.addVariableCollection({ id: 'density', name: 'Density', modeIds: [] });
    expect(
      store.addVariableMode({ id: 'dark-a', groupId: 'scheme', name: 'Dark', sets: [] }).ok,
    ).toBe(true);

    // Same name, same Group — refused.
    expect(
      store.addVariableMode({ id: 'dark-z', groupId: 'scheme', name: 'Dark', sets: [] }),
    ).toEqual({
      ok: false,
      reason: 'VariableModeNameConflict',
      conflictingIds: ['dark-a'],
    });

    // Same name, a different Group — allowed, and reported as no conflict.
    expect(
      store.addVariableMode({ id: 'dark-z', groupId: 'density', name: 'Dark', sets: [] }).ok,
    ).toBe(true);
    expect(store.getNameConflicts()).toEqual([]);

    // And moving it back in collides again, by id.
    expect(store.updateVariableMode('dark-z', { groupId: 'scheme' })).toEqual({
      ok: false,
      reason: 'VariableModeNameConflict',
      conflictingIds: ['dark-a'],
    });
  });

  it('rejects malformed UTF-16 before persisting any named entity', () => {
    const { store } = openStore();
    expect(store.addSet({ id: 'bad-set', name: '\uD800', variables: {} })).toEqual({
      ok: false,
      reason: 'InvalidName',
      validationError: 'Name must be well-formed UTF-16',
    });
    store.addSet({ id: 'set', name: 'Tokens', variables: {} });
    expect(
      store.setVariable('set', variableId('var-bad'), {
        ...NUMBER_VARIABLE,
        id: variableId('var-bad'),
        setId: 'set',
        path: 'bad.\uDC00',
        name: 'bad.\uDC00',
      }),
    ).toEqual({
      ok: false,
      reason: 'InvalidName',
      validationError: 'Variable path must be well-formed UTF-16',
    });
    expect(
      store.addVariableCollection({
        id: 'bad-collection',
        name: '\uD801',
        modeIds: [],
      }).ok,
    ).toBe(false);
    // A Theme's `groupId` is an IDENTITY, not a display name, so a malformed
    // one throws the way its sibling `id` does rather than answering with a
    // structured `InvalidName` the way the user-typed names above do.
    expect(() =>
      store.addVariableMode({
        id: 'bad-mode',
        name: 'Mode',
        groupId: '\uDC00',
        sets: [],
      }),
    ).toThrow(
      expect.objectContaining({ code: 'VariableDataValidationFailed' }),
    );
    expect(store.getSet('bad-set')).toBeUndefined();
    expect(store.getVariable(variableId('var-bad'))).toBeUndefined();
    expect(store.getVariableCollection('bad-collection')).toBeUndefined();
    expect(store.getVariableMode('bad-mode')).toBeUndefined();
  });
});

describe('offline conflict convergence', () => {
  it('preserves offline same-name variables and exposes identical deterministic conflict state', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Tokens', variables: {} });
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    const leftId = addVariable(left.store, 'set', 'var-z', 'shared.path');
    const rightId = addVariable(right.store, 'set', 'var-a', 'shared.path');

    mergeBoth(left.ydoc, right.ydoc);

    const expected = [
      {
        kind: 'VariableNameConflict',
        setId: 'set',
        path: 'shared.path',
        conflictingIds: [rightId, leftId],
      },
    ];
    expect(left.store.getNameConflicts()).toEqual(expected);
    expect(right.store.getNameConflicts()).toEqual(expected);
    expect(left.store.getVariable(leftId)?.path).toBe('shared.path');
    expect(left.store.getVariable(rightId)?.path).toBe('shared.path');
    expect(left.store.getSet('set')?.variables.size).toBe(2);
  });

  it('converges after offline renames regardless of update order and can resolve by stable ID', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Tokens', variables: {} });
    const a = addVariable(baseline.store, 'set', 'var-a', 'left.path');
    const z = addVariable(baseline.store, 'set', 'var-z', 'right.path');
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    left.store.renameVariable(a, 'left.path', 'same.path');
    right.store.renameVariable(z, 'right.path', 'same.path');

    mergeBoth(left.ydoc, right.ydoc, true);
    expect(left.store.getNameConflicts()).toEqual(right.store.getNameConflicts());
    expect(left.store.getNameConflicts()).toEqual([
      {
        kind: 'VariableNameConflict',
        setId: 'set',
        path: 'same.path',
        conflictingIds: [a, z],
      },
    ]);

    expect(left.store.renameVariable(z, 'same.path', 'resolved.path')).toEqual({
      ok: true,
    });
    expect(left.store.getNameConflicts()).toEqual([]);
    expect(left.store.getVariable(a)?.path).toBe('same.path');
    expect(left.store.getVariable(z)?.path).toBe('resolved.path');
  });

  it('preserves remote set conflicts without changing ID order, statuses, or cascade', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set-a', name: 'Alpha', variables: {} });
    baseline.store.addSet({ id: 'set-z', name: 'Zulu', variables: {} });
    addVariable(baseline.store, 'set-a', 'var-a', 'shared');
    addVariable(baseline.store, 'set-z', 'var-z', 'shared');
    baseline.store.setTokenSetStatus('set-a', 'reference-only');
    baseline.store.setTokenSetStatus('set-z', 'enabled');
    const order = baseline.store.getSetOrder();
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    left.store.updateSet('set-a', { name: 'Same' });
    right.store.updateSet('set-z', { name: 'Same' });

    mergeBoth(left.ydoc, right.ydoc);
    expect(left.store.getNameConflicts()).toContainEqual({
      kind: 'VariableSetNameConflict',
      name: 'Same',
      conflictingIds: ['set-a', 'set-z'],
    });
    expect(left.store.getSetOrder()).toEqual(order);
    expect(left.store.getTokenSetStatus('set-a')).toBe('reference-only');
    expect(left.store.getTokenSetStatus('set-z')).toBe('enabled');
    expect(left.store.getFlatContext().get('shared')?.id).toBe(variableId('var-z'));
  });

  it('converges offline set, collection, and mode duplicates in either merge order', () => {
    const left = openStore();
    const right = openStore();
    left.store.addSet({ id: 'set-z', name: 'Tokens', variables: {} });
    right.store.addSet({ id: 'set-a', name: 'Tokens', variables: {} });
    left.store.addVariableCollection({
      id: 'collection-z',
      name: 'Theme',
      modeIds: [],
    });
    right.store.addVariableCollection({
      id: 'collection-a',
      name: 'Theme',
      modeIds: [],
    });
    left.store.addVariableMode({
      id: 'mode-z',
      groupId: 'collection-z',
      name: 'Dark',
      sets: [],
    });
    right.store.addVariableMode({
      id: 'mode-a',
      groupId: 'collection-a',
      name: 'Dark',
      sets: [],
    });

    mergeBoth(left.ydoc, right.ydoc, true);

    const expected = [
      {
        kind: 'VariableCollectionNameConflict',
        name: 'Theme',
        conflictingIds: ['collection-a', 'collection-z'],
      },
      {
        kind: 'VariableSetNameConflict',
        name: 'Tokens',
        conflictingIds: ['set-a', 'set-z'],
      },
    ];
    // The two Groups collide by NAME, but each owns its own "Dark" — Theme
    // names are scoped to a Group by ID, so same-named Themes in different
    // Groups are not a conflict. Under the old name-scoped model both Groups
    // were spelled "Theme", so these two read as one scope and collided.
    expect(left.store.getNameConflicts()).toEqual(expected);
    expect(right.store.getNameConflicts()).toEqual(expected);
    expect(left.store.getSets().size).toBe(2);
    expect(left.store.getVariableCollections().size).toBe(2);
    expect(left.store.getVariableModes().size).toBe(2);
  });

  // A CRDT merge can leave two Tokens on one path; the local store keeps both
  // readable by identity and reports the conflict. The canonical store codec
  // refuses to import that document rather than silently dropping one of them
  // — 'duplicate path' is one of the stable diagnostic categories.
  it('keeps both IDs readable on a duplicate path and refuses the import structurally', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Tokens', variables: {} });
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    const a = addVariable(left.store, 'set', 'var-a', 'same.path');
    const z = addVariable(right.store, 'set', 'var-z', 'same.path');
    mergeBoth(left.ydoc, right.ydoc, true);

    expect(left.store.getVariable(a)?.id).toBe(a);
    expect(left.store.getVariable(z)?.id).toBe(z);
    expect(left.store.getNameConflicts()).toEqual([
      {
        kind: 'VariableNameConflict',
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
      left.store.addSet({ id: 'set-z', name: 'Tokens', variables: {} });
      right.store.addSet({ id: 'set-a', name: 'Tokens', variables: {} });
      left.store.addVariableCollection({
        id: 'collection-z',
        name: 'Theme',
        modeIds: [],
      });
      right.store.addVariableCollection({
        id: 'collection-a',
        name: 'Theme',
        modeIds: [],
      });
      left.store.addVariableMode({
        id: 'mode-z',
        groupId: 'collection-z',
        name: 'Dark',
        sets: [],
      });
      right.store.addVariableMode({
        id: 'mode-a',
        groupId: 'collection-a',
        name: 'Dark',
        sets: [],
      });
      left.store.updateVariableCollection('collection-z', { modeIds: ['mode-z'] });
      right.store.updateVariableCollection('collection-a', { modeIds: ['mode-a'] });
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
        [...restored.store.getVariableCollections()].map(([id, item]) => [id, item.name]).sort(),
      ).toEqual([
        ['collection-a', 'Theme'],
        ['collection-z', 'Theme'],
      ]);
      expect(
        [...restored.store.getVariableModes()].map(([id, item]) => [id, item.name]).sort(),
      ).toEqual([
        ['mode-a', 'Dark'],
        ['mode-z', 'Dark'],
      ]);
    }
  });

  it('tracks zero, one, and many conflicts synchronously after remote rename and ID delete', () => {
    const baseline = openStore();
    baseline.store.addSet({ id: 'set', name: 'Tokens', variables: {} });
    const left = fork(baseline.ydoc);
    const right = fork(baseline.ydoc);
    const a = addVariable(left.store, 'set', 'var-a', 'same');
    const b = addVariable(right.store, 'set', 'var-b', 'same');
    mergeBoth(left.ydoc, right.ydoc);
    expect(left.store.getNameConflicts()).toHaveLength(1);

    expect(left.store.renameVariable(b, 'same', 'different')).toEqual({
      ok: true,
    });
    expect(left.store.getNameConflicts()).toHaveLength(0);
    expect(left.store.renameVariable(b, 'different', 'same')).toEqual({
      ok: false,
      reason: 'VariableNameConflict',
      conflictingIds: [a],
    });
    expect(left.store.removeVariable(a).kind).toBe('Found');
    expect(left.store.getNameConflicts()).toHaveLength(0);
  });
});

describe('deterministic conflict derivation', () => {
  const wellFormedName = fc.oneof(
    fc.string({ unit: 'grapheme', minLength: 1, maxLength: 8 }),
    fc.constantFrom('\0', '\uFFFD', 'e\u0301', '😀', '𝄞'),
  );

  it('projects all four conflict kinds identically through full and indexed lanes', () => {
    const duplicateVariables = (setId: string): MaterializedVariableSet => ({
      id: setId,
      name: 'Same set',
      variables: variableMap({
        [`${setId}-z`]: {
          ...NUMBER_VARIABLE,
          id: variableId(`${setId}-z`),
          setId,
          path: 'same',
          name: 'same',
        },
        [`${setId}-a`]: {
          ...NUMBER_VARIABLE,
          id: variableId(`${setId}-a`),
          setId,
          path: 'same',
          name: 'same',
        },
      }),
    });
    const source = {
      sets: new Map([
        ['z', duplicateVariables('z')],
        ['aa', duplicateVariables('aa')],
      ]),
      collections: new Map([
        ['collection-z', { id: 'collection-z', name: 'Same collection', modeIds: [] }],
        ['collection-a', { id: 'collection-a', name: 'Same collection', modeIds: [] }],
      ]),
      modes: new Map([
        ['mode-z', { id: 'mode-z', groupId: 'z', name: 'Same mode', sets: [] }],
        ['mode-a', { id: 'mode-a', groupId: 'z', name: 'Same mode', sets: [] }],
        ['mode-b', { id: 'mode-b', groupId: 'aa', name: 'Same mode', sets: [] }],
        ['mode-c', { id: 'mode-c', groupId: 'aa', name: 'Same mode', sets: [] }],
      ]),
    };
    const index = new NameOwnershipIndex();
    index.rebuildSets(source.sets);
    index.rebuildCollections(source.collections);
    index.rebuildModes(source.modes);

    expect(index.getConflicts()).toEqual(deriveNameConflicts(source));
    expect(new Set(index.getConflicts().map(({ kind }) => kind))).toEqual(
      new Set([
        'VariableNameConflict',
        'VariableSetNameConflict',
        'VariableCollectionNameConflict',
        'VariableModeNameConflict',
      ]),
    );
  });

  it('property: incremental deltas equal a freshly rebuilt four-kind projector after every mutation', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('path', 'setName', 'collectionName', 'modeScope'), {
          minLength: 1,
          maxLength: 40,
        }),
        (operations) => {
          const makeVariable = (id: string, setId: string, path: string): MaterializedVariable => ({
            ...NUMBER_VARIABLE,
            id: variableId(id),
            setId,
            path,
            name: path,
          });
          const sets = new Map<string, MaterializedVariableSet>([
            [
              'aa',
              {
                id: 'aa',
                name: 'Same set',
                variables: variableMap({
                  'aa-a': makeVariable('aa-a', 'aa', 'same'),
                  'aa-z': makeVariable('aa-z', 'aa', 'same'),
                }),
              },
            ],
            [
              'z',
              {
                id: 'z',
                name: 'Same set',
                variables: variableMap({
                  'z-a': makeVariable('z-a', 'z', 'same'),
                  'z-z': makeVariable('z-z', 'z', 'same'),
                }),
              },
            ],
          ]);
          const collections = new Map<string, VariableCollection>([
            ['collection-a', { id: 'collection-a', name: 'Same collection', modeIds: [] }],
            ['collection-z', { id: 'collection-z', name: 'Same collection', modeIds: [] }],
          ]);
          const modes = new Map<string, VariableMode>([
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
          const source: VariableConflictSource = { sets, collections, modes };
          const index = new NameOwnershipIndex();
          index.rebuildSets(sets);
          index.rebuildCollections(collections);
          index.rebuildModes(modes);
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
                variables: new Map(set.variables).set(
                  variableId('aa-a'),
                  makeVariable('aa-a', 'aa', nextPath),
                ),
              });
              index.applySetChanges([
                {
                  kind: 'variable',
                  setId: 'aa',
                  variableId: variableId('aa-a'),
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
              const collection = {
                ...previous,
                name: collectionName,
              };
              collections.set('collection-a', collection);
              index.applyCollectionChanges([{ id: 'collection-a', previous, collection }]);
            } else {
              modeGroup = modeGroup === 'z' ? 'aaa' : 'z';
              for (const id of ['mode-b', 'mode-c']) {
                const previous = modes.get(id)!;
                const mode = { ...previous, group: modeGroup };
                modes.set(id, mode);
                index.applyModeChanges([{ id, previous, mode }]);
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
          const makeSets = (orderedIds: readonly string[]): Map<string, MaterializedVariableSet> =>
            new Map(orderedIds.map((id) => [id, { id, name, variables: new Map() }]));

          const first = deriveNameConflicts({
            sets: makeSets(order(firstKeys)),
            modes: new Map(),
            collections: new Map(),
          });
          const second = deriveNameConflicts({
            sets: makeSets(order(secondKeys)),
            modes: new Map(),
            collections: new Map(),
          });
          expect(first).toEqual(second);
          expect(first).toEqual([
            {
              kind: 'VariableSetNameConflict',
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

  it('property: offline update order converges to the same sorted variable conflict', () => {
    fc.assert(
      fc.property(
        wellFormedName,
        fc.uniqueArray(fc.nat({ max: 10_000 }), { minLength: 2, maxLength: 2 }),
        fc.boolean(),
        (name, rawIds, reverse) => {
          const path = `scope.${name}`;
          const ids = rawIds.map((id) => variableId(`var-${id}`));
          const baseline = openStore();
          baseline.store.addSet({ id: 'set', name: 'Tokens', variables: {} });
          const left = fork(baseline.ydoc);
          const right = fork(baseline.ydoc);
          addVariable(left.store, 'set', ids[0]!, path);
          addVariable(right.store, 'set', ids[1]!, path);

          mergeBoth(left.ydoc, right.ydoc, reverse);

          const expected = [
            {
              kind: 'VariableNameConflict',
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
      const sets = new Map<string, MaterializedVariableSet>([
        ['z', { id: 'z', name, variables: new Map() }],
        ['a', { id: 'a', name, variables: new Map() }],
      ]);
      expect(deriveNameConflicts({ sets, modes: new Map(), collections: new Map() })).toEqual([
        {
          kind: 'VariableSetNameConflict',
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
      variables: new Map<VariableId, MaterializedVariable>(),
    };
    const second = {
      id: 'z',
      name: 'Same',
      variables: new Map<VariableId, MaterializedVariable>(),
    };
    const conflicts = deriveNameConflicts({
      sets: new Map([
        ['a', first],
        ['z', second],
      ]),
      modes: new Map(),
      collections: new Map(),
    });

    expect(Object.isFrozen(conflicts)).toBe(true);
    expect(Object.isFrozen(conflicts[0])).toBe(true);
    expect(Object.isFrozen(conflicts[0]!.conflictingIds)).toBe(true);
    expect(() => (conflicts[0]!.conflictingIds as string[]).push('changed')).toThrow();
    expect(Object.isFrozen(first)).toBe(false);
    first.name = 'Caller can still edit';
  });
});
