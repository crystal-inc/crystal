import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { VariableStore } from '../../src/variables/VariableStore';
import { PersistedVariableDecodeError } from '../../src/variables/persistedVariable';
import {
  SET_VARIABLES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  VAR_PATH,
  VAR_TYPE,
  VAR_VALUE,
} from '../../src/variables/keys';
import { type ModeSetConfig, type VariableId } from '../../src/variables/types';
import { deserializeDtcgIntoVariableStore } from '../../src/variables/serialization';
import { VariableImportReferenceError } from '../../src/variables/serialization/storeCodec';
import { isVariableScope, VARIABLE_SCOPE_VALUES } from '../../src/variables/scopes';
import { assertWellFormedUtf16, VariableDataValidationError } from '../../src/variables/validation';

interface VariableStoreOptions {
  readonly variableIdGenerator?: () => string;
  readonly onOwnershipIndexRebuild?: (
    domain: 'sets' | 'modes' | 'collections',
    stats?: { readonly variablesVisited: number },
  ) => void;
  readonly onVariableStoreWork?: (stats: {
    readonly shadowVariablesDecoded: number;
    readonly ownershipVariablesChanged: number;
    readonly pathBucketsVisited: number;
    readonly entityNameBucketsVisited: number;
    readonly conflictBucketsVisited: number;
    readonly flatVariablesVisited: number;
  }) => void;
}

function freshStore(options?: VariableStoreOptions) {
  const ydoc = new Y.Doc();
  const ySets = ydoc.getMap<Y.Map<unknown>>('tokenSets');
  const yModes = ydoc.getMap<Y.Map<unknown>>('themes');
  const yCollections = ydoc.getMap<Y.Map<unknown>>('themeGroups');
  const yActiveModes = ydoc.getMap<string>('activeThemes');
  const ySetStatuses = ydoc.getMap<string>('tokenSetStatuses');
  const store = Reflect.construct(VariableStore, [
    ydoc,
    ySets,
    yModes,
    yCollections,
    yActiveModes,
    ySetStatuses,
    Symbol('test'),
    options,
  ]) as VariableStore;
  return { ydoc, ySets, yModes, store };
}

function numberVariable(id: string, setId: string, path: string, source = '1') {
  return {
    id: id as VariableId,
    setId,
    path,
    name: path,
    type: 'number' as const,
    value: { type: 'number' as const, source },
  };
}

function stateOf(ydoc: Y.Doc): number[] {
  return [...Y.encodeStateAsUpdate(ydoc)];
}

describe('VariableStore canonical preparation', () => {
  it('reports malformed UTF-16 through the stable typed validation boundary', () => {
    expect(() => assertWellFormedUtf16('\uD800', 'variable.name')).toThrow(
      expect.objectContaining({
        name: 'VariableDataValidationError',
        code: 'VariableDataValidationFailed',
        failure: expect.objectContaining({ reason: 'MalformedUtf16', field: 'variable.name' }),
      }),
    );
    try {
      assertWellFormedUtf16('\uD800', 'variable.name');
    } catch (error) {
      expect(error).toBeInstanceOf(VariableDataValidationError);
      expect(error).not.toBeInstanceOf(RangeError);
      expect(Object.isFrozen((error as VariableDataValidationError).failure)).toBe(true);
    }
  });

  it.each([
    ['set root identity', 'set-id', 'other-id', 'Set', undefined],
    ['set numeric name', 'set-id', 'set-id', 42, undefined],
    ['set missing name', 'set-id', 'set-id', undefined, undefined],
    ['set invalid name', 'set-id', 'set-id', '{bad}', undefined],
    ['mode root identity', 'mode-id', 'other-id', 'Mode', 'Group'],
    ['mode empty name', 'mode-id', 'mode-id', '', 'Group'],
    ['mode empty group', 'mode-id', 'mode-id', 'Mode', ''],
    ['mode malformed group', 'mode-id', 'mode-id', 'Mode', '\uD800'],
    ['collection root identity', 'collection-id', 'other-id', 'Collection', undefined],
    ['collection numeric name', 'collection-id', 'collection-id', 42, undefined],
    ['collection invalid name', 'collection-id', 'collection-id', 'bad/name', undefined],
  ])('fails closed on remote %s data', (label, rootId, embeddedId, name, group) => {
    const ydoc = new Y.Doc();
    const ySets = ydoc.getMap<Y.Map<unknown>>('tokenSets');
    const yModes = ydoc.getMap<Y.Map<unknown>>('themes');
    const yCollections = ydoc.getMap<Y.Map<unknown>>('themeGroups');
    const record = new Y.Map<unknown>();
    record.set(SYS_ID, embeddedId);
    if (name !== undefined) record.set(SYS_NAME, name);
    if (label.startsWith('set')) record.set(SET_VARIABLES, new Y.Map());
    if (label.startsWith('mode')) {
      record.set('themeGroupName', group);
      record.set('tokenSetStatuses', []);
      yModes.set(rootId, record);
    } else if (label.startsWith('collection')) {
      record.set('themeIds', []);
      yCollections.set(rootId, record);
    } else {
      ySets.set(rootId, record);
    }

    let caught: unknown;
    try {
      Reflect.construct(VariableStore, [
        ydoc,
        ySets,
        yModes,
        yCollections,
        ydoc.getMap<string>('activeThemes'),
        ydoc.getMap<string>('tokenSetStatuses'),
        Symbol('test'),
      ]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'VariableDataValidationError',
      code: 'VariableDataValidationFailed',
    });
    const typed = caught as Error & { failure: object };
    expect(typed.cause).toBe(typed.failure);
    expect(Object.isFrozen(typed.failure)).toBe(true);
  });

  it('rejects an invalid remote set status instead of exposing the cast value', () => {
    const { store } = freshStore();
    const statuses = (store as any).ySetStatuses as Y.Map<string>;
    statuses.set('set', 'invalid');
    expect(() => store.getSetStatus('set')).toThrow(
      expect.objectContaining({
        name: 'VariableDataValidationError',
        code: 'VariableDataValidationFailed',
        failure: expect.objectContaining({ reason: 'InvalidRelation' }),
      }),
    );
  });

  it.each([
    ['Token Set', 'tokenSets', 'variables'],
    ['Theme Group', 'themeGroups', 'modeIds'],
  ] as const)(
    'rejects a forged canonical %s record containing a nested legacy field',
    (_label, rootName, legacyField) => {
      const ydoc = new Y.Doc();
      const record = new Y.Map<unknown>();
      record.set(SYS_ID, 'legacy');
      record.set(SYS_NAME, 'Legacy');
      record.set(legacyField, legacyField === 'variables' ? new Y.Map() : []);
      ydoc.getMap<Y.Map<unknown>>(rootName).set('legacy', record);

      expect(() =>
        Reflect.construct(VariableStore, [
          ydoc,
          ydoc.getMap<Y.Map<unknown>>('tokenSets'),
          ydoc.getMap<Y.Map<unknown>>('themes'),
          ydoc.getMap<Y.Map<unknown>>('themeGroups'),
          ydoc.getMap<string>('activeThemes'),
          ydoc.getMap<string>('tokenSetStatuses'),
          Symbol('test'),
        ]),
      ).toThrow(
        expect.objectContaining({
          name: 'VariableDataValidationError',
          code: 'VariableDataValidationFailed',
          failure: expect.objectContaining({ reason: 'InvalidRelation' }),
        }),
      );
    },
  );

  it('does not expose a runtime-mutable canonical scope lookup', () => {
    const exposed = VARIABLE_SCOPE_VALUES as unknown as {
      add?: (value: string) => unknown;
      push?: (value: string) => unknown;
    };
    expect(() => (exposed.add ?? exposed.push)!.call(exposed, 'NOT_A_SCOPE')).toThrow();
    expect(isVariableScope('NOT_A_SCOPE')).toBe(false);
  });

  it('returns frozen InvalidName results for non-string public add and update names', () => {
    const { ydoc, store } = freshStore();
    store.addSet({ id: 'set', name: 'Set', variables: {} });
    store.addVariableMode({
      id: 'mode',
      name: 'Mode',
      group: 'Group',
      selectedSets: [],
    });
    store.addVariableCollection({
      id: 'collection',
      name: 'Collection',
      modeIds: ['mode'],
    });

    const actions = [
      () => store.addSet({ id: 'bad-set', name: 42 as never, variables: {} }),
      () =>
        store.addVariableMode({
          id: 'bad-mode',
          name: 42 as never,
          group: 'Group',
          selectedSets: [],
        }),
      () =>
        store.addVariableCollection({
          id: 'bad-collection',
          name: 42 as never,
          modeIds: [],
        }),
      () => store.updateSet('set', { name: 42 as never }),
      () => store.updateVariableMode('mode', { name: 42 as never }),
      () => store.updateVariableCollection('collection', { name: 42 as never }),
    ];

    for (const action of actions) {
      const before = stateOf(ydoc);
      const result = action();
      expect(result).toMatchObject({ ok: false, reason: 'InvalidName' });
      expect(Object.isFrozen(result)).toBe(true);
      expect(stateOf(ydoc)).toEqual(before);
    }
  });

  it('returns frozen InvalidName results for non-string public variable paths', () => {
    const { ydoc, store } = freshStore();
    store.addSet({ id: 'set', name: 'Set', variables: {} });
    const before = stateOf(ydoc);

    const result = store.setVariable('set', 'variable' as VariableId, {
      ...numberVariable('variable', 'set', 'valid'),
      path: 42 as never,
    });

    expect(result).toMatchObject({ ok: false, reason: 'InvalidName' });
    expect(Object.isFrozen(result)).toBe(true);
    expect(stateOf(ydoc)).toEqual(before);
  });

  it.each([
    ['set', '', (store: VariableStore) => store.addSet({ id: '', name: 'Set', variables: {} })],
    [
      'set',
      '\uD800',
      (store: VariableStore) => store.addSet({ id: '\uD800', name: 'Set', variables: {} }),
    ],
    [
      'mode',
      '',
      (store: VariableStore) =>
        store.addVariableMode({
          id: '',
          name: 'Mode',
          group: 'Group',
          selectedSets: [],
        }),
    ],
    [
      'mode',
      '\uD800',
      (store: VariableStore) =>
        store.addVariableMode({
          id: '\uD800',
          name: 'Mode',
          group: 'Group',
          selectedSets: [],
        }),
    ],
    [
      'collection',
      '',
      (store: VariableStore) =>
        store.addVariableCollection({
          id: '',
          name: 'Collection',
          modeIds: [],
        }),
    ],
    [
      'collection',
      '\uD800',
      (store: VariableStore) =>
        store.addVariableCollection({
          id: '\uD800',
          name: 'Collection',
          modeIds: [],
        }),
    ],
  ])('rejects invalid %s identity %j without a write or notification', (_kind, _id, mutate) => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() => mutate(store)).toThrow(
      expect.objectContaining({
        code: 'VariableDataValidationFailed',
      }),
    );

    expect(stateOf(ydoc)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it.each([
    [
      'collection.modeIds',
      {
        sets: {},
        modes: {},
        collections: {
          collection: {
            id: 'collection',
            name: 'Collection',
            modeIds: ['\uD800'],
          },
        },
        activeModes: {},
        setStatuses: {},
      },
    ],
    [
      'mode.selectedSets',
      {
        sets: {},
        collections: {},
        activeModes: {},
        setStatuses: {},
        modes: {
          mode: {
            id: 'mode',
            name: 'Mode',
            group: 'Group',
            selectedSets: [{ setId: '\uD800', status: 'enabled' }],
          },
        },
      },
    ],
    [
      'activeModes.collection',
      {
        sets: {},
        modes: {},
        collections: {},
        activeModes: { ['\uD800']: 'mode' },
        setStatuses: {},
      },
    ],
    [
      'activeModes.mode',
      {
        sets: {},
        modes: {},
        collections: {},
        activeModes: { collection: '\uD800' },
        setStatuses: {},
      },
    ],
    [
      'setStatuses',
      {
        sets: {},
        modes: {},
        collections: {},
        activeModes: {},
        setStatuses: { ['\uD800']: 'enabled' },
      },
    ],
  ])('rejects malformed import relation %s before any write', (_relation, data) => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() => deserializeDtcgIntoVariableStore(store, data as never)).toThrow(
      expect.objectContaining({
        code: 'VariableDataValidationFailed',
      }),
    );
    expect(stateOf(ydoc)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it.each([
    [
      'mode',
      {
        sets: {},
        collections: {},
        activeModes: {},
        setStatuses: {},
        modes: {
          record: {
            id: 'different',
            name: 'Mode',
            group: 'Group',
            selectedSets: [],
          },
        },
      },
    ],
    [
      'collection',
      {
        sets: {},
        modes: {},
        activeModes: {},
        setStatuses: {},
        collections: {
          record: { id: 'different', name: 'Collection', modeIds: [] },
        },
      },
    ],
  ])(
    'rejects mismatched import %s record and embedded identities before any write',
    (_kind, data) => {
      const { ydoc, store } = freshStore();
      const before = stateOf(ydoc);
      const listener = vi.fn();
      store.subscribe(listener);

      expect(() => deserializeDtcgIntoVariableStore(store, data as never)).toThrow(
        expect.objectContaining({
          code: 'VariableDataValidationFailed',
          failure: expect.objectContaining({ reason: 'IdentityMismatch' }),
        }),
      );
      expect(stateOf(ydoc)).toEqual(before);
      expect(listener).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['variable.id', { id: 'other' }],
    ['variable.setId', { setId: 'other-set' }],
  ])('rejects mismatched %s instead of overwriting the supplied identity', (_field, identity) => {
    const { ydoc, store } = freshStore();
    store.addSet({ id: 'set', name: 'Set', variables: {} });
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() =>
      store.setVariable(
        'set',
        'variable' as VariableId,
        {
          ...numberVariable('variable', 'set', 'value'),
          ...identity,
        } as never,
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'VariableDataValidationFailed',
        failure: expect.objectContaining({ reason: 'IdentityMismatch' }),
      }),
    );
    expect(stateOf(ydoc)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it('rejects an applyImportPlan variable record-key mismatch before any write', () => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);

    expect(() =>
      store.applyImportPlan({
        sets: [
          {
            id: 'set',
            name: 'Set',
            variables: { record: numberVariable('different', 'set', 'value') },
          },
        ],
        modes: [],
        collections: [],
        activeModes: new Map(),
        setStatuses: new Map(),
        baseFontSize: 16,
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'VariableDataValidationFailed',
        failure: expect.objectContaining({ reason: 'IdentityMismatch' }),
      }),
    );
    expect(stateOf(ydoc)).toEqual(before);
  });

  it('add mode clones selectedSets without freezing caller-owned input', () => {
    const { yModes, store } = freshStore();
    const selected: { setId: string; status: 'enabled' | 'source' | 'disabled' } = {
      setId: 'set',
      status: 'enabled',
    };
    const mode = {
      id: 'mode',
      name: 'Mode',
      group: 'Group',
      selectedSets: [selected],
    };

    store.addVariableMode(mode);
    selected.status = 'disabled';
    mode.selectedSets.push({ setId: 'other', status: 'source' });

    expect(Object.isFrozen(mode)).toBe(false);
    expect(Object.isFrozen(mode.selectedSets)).toBe(false);
    expect(Object.isFrozen(selected)).toBe(false);
    expect(store.getVariableMode('mode')?.selectedSets).toEqual([
      { setId: 'set', status: 'enabled' },
    ]);
    expect(yModes.get('mode')?.get('tokenSetStatuses')).toEqual([
      { tokenSetId: 'set', status: 'enabled' },
    ]);
  });

  it('update mode clones selectedSets without freezing caller-owned input', () => {
    const { yModes, store } = freshStore();
    store.addVariableMode({
      id: 'mode',
      name: 'Mode',
      group: 'Group',
      selectedSets: [],
    });
    const selected: { setId: string; status: 'enabled' | 'source' | 'disabled' } = {
      setId: 'set',
      status: 'source',
    };
    const selectedSets = [selected];

    store.updateVariableMode('mode', { selectedSets });
    selected.status = 'disabled';
    selectedSets.push({ setId: 'other', status: 'enabled' });

    expect(Object.isFrozen(selectedSets)).toBe(false);
    expect(Object.isFrozen(selected)).toBe(false);
    expect(store.getVariableMode('mode')?.selectedSets).toEqual([
      { setId: 'set', status: 'source' },
    ]);
    expect(yModes.get('mode')?.get('tokenSetStatuses')).toEqual([
      { tokenSetId: 'set', status: 'reference-only' },
    ]);
  });

  it('import mode clones selectedSets without freezing the serialized input', () => {
    const { yModes, store } = freshStore();
    const selected: { setId: string; status: 'enabled' | 'source' | 'disabled' } = {
      setId: 'set',
      status: 'enabled',
    };
    const data = {
      sets: { set: { name: 'Set', variables: {} } },
      collections: {},
      modes: {
        mode: {
          id: 'mode',
          name: 'Mode',
          group: 'Group',
          selectedSets: [selected],
        },
      },
      activeModes: {},
      setStatuses: {},
    };

    deserializeDtcgIntoVariableStore(store, data);
    selected.status = 'disabled';
    data.modes.mode.selectedSets.push({ setId: 'set', status: 'source' });

    expect(Object.isFrozen(data)).toBe(false);
    expect(Object.isFrozen(selected)).toBe(false);
    expect(store.getVariableMode('mode')?.selectedSets).toEqual([
      { setId: 'set', status: 'enabled' },
    ]);
    expect(yModes.get('mode')?.get('tokenSetStatuses')).toEqual([
      { tokenSetId: 'set', status: 'enabled' },
    ]);
  });

  it.each([
    ['invalid status', [{ setId: 'set', status: 'invalid' }]],
    [
      'duplicate set',
      [
        { setId: 'set', status: 'enabled' },
        { setId: 'set', status: 'disabled' },
      ],
    ],
  ])('rejects add mode %s through canonical preparation without a write', (_case, selectedSets) => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() =>
      store.addVariableMode({
        id: 'mode',
        name: 'Mode',
        group: 'Group',
        selectedSets,
      } as never),
    ).toThrow(expect.objectContaining({ code: 'VariableDataValidationFailed' }));
    expect(stateOf(ydoc)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it('rejects invalid selectedSets through update without a write', () => {
    const { ydoc, store } = freshStore();
    store.addVariableMode({
      id: 'existing',
      name: 'Mode',
      group: 'Group',
      selectedSets: [],
    });
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() =>
      store.updateVariableMode('existing', {
        selectedSets: [
          { setId: 'set', status: 'enabled' },
          { setId: 'set', status: 'source' },
        ],
      }),
    ).toThrow(expect.objectContaining({ code: 'VariableDataValidationFailed' }));
    expect(stateOf(ydoc)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it('rejects invalid imported selectedSets before any write', () => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);

    expect(() =>
      deserializeDtcgIntoVariableStore(store, {
        sets: { set: { name: 'Set', variables: {} } },
        collections: {},
        activeModes: {},
        setStatuses: {},
        modes: {
          mode: {
            id: 'mode',
            name: 'Mode',
            group: 'Group',
            selectedSets: [{ setId: 'set', status: 'invalid' }],
          },
        },
      } as never),
    ).toThrow(expect.objectContaining({ code: 'VariableDataValidationFailed' }));
    expect(stateOf(ydoc)).toEqual(before);
  });

  it('rejects duplicate collection relationships through add and update preparation', () => {
    const { ydoc, store } = freshStore();
    store.addVariableCollection({
      id: 'existing',
      name: 'Existing',
      modeIds: [],
    });
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() =>
      store.addVariableCollection({
        id: 'collection',
        name: 'Collection',
        modeIds: ['mode', 'mode'],
      }),
    ).toThrow(expect.objectContaining({ code: 'VariableDataValidationFailed' }));
    expect(() =>
      store.updateVariableCollection('existing', {
        modeIds: ['mode', 'mode'],
      }),
    ).toThrow(expect.objectContaining({ code: 'VariableDataValidationFailed' }));
    expect(stateOf(ydoc)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it.each([
    ['missing collection', 'missing', 'mode'],
    ['missing mode', 'collection', 'missing'],
    ['mode outside collection', 'collection', 'other-mode'],
  ])('rejects active-mode relationship context: %s', (_case, collectionId, modeId) => {
    const { ydoc, store } = freshStore();
    store.addVariableMode({
      id: 'mode',
      name: 'Mode',
      group: 'Group',
      selectedSets: [],
    });
    store.addVariableMode({
      id: 'other-mode',
      name: 'Other',
      group: 'Group',
      selectedSets: [],
    });
    store.addVariableCollection({
      id: 'collection',
      name: 'Collection',
      modeIds: ['mode'],
    });
    const before = stateOf(ydoc);

    expect(() => store.setActiveVariableMode(collectionId, modeId)).toThrow(
      expect.objectContaining({ code: 'VariableDataValidationFailed' }),
    );
    expect(stateOf(ydoc)).toEqual(before);
  });

  it('rejects an invalid runtime set status without a write', () => {
    const { ydoc, store } = freshStore();
    store.addSet({ id: 'set', name: 'Set', variables: {} });
    const before = stateOf(ydoc);

    expect(() => store.setSetStatus('set', 'invalid' as never)).toThrow(
      expect.objectContaining({ code: 'VariableDataValidationFailed' }),
    );
    expect(stateOf(ydoc)).toEqual(before);
  });

  it.each([
    ['unknown', 'number', ['NOT_A_SCOPE']],
    ['inapplicable', 'number', ['ALL_FILLS']],
  ])('does not persist removed %s variable scopes', (_case, type, scopes) => {
    const { ySets, store } = freshStore();
    const listener = vi.fn();
    store.subscribe(listener);

    expect(
      store.addSet({
        id: 'set',
        name: 'Set',
        variables: {
          variable: {
            ...numberVariable('variable', 'set', 'value'),
            type: type as 'number',
            scopes: scopes as never,
          },
        },
      }),
    ).toEqual({ ok: true, setId: 'set' });

    expect(store.getVariable('variable' as VariableId)?.scopes).toBeUndefined();
    const raw = (ySets.get('set')?.get('tokens') as Y.Map<Y.Map<unknown>>).get(
      'variable',
    );
    expect(raw?.has('scopes')).toBe(false);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('keeps valid hostile identity strings such as __proto__ safe', () => {
    const { store } = freshStore();
    expect(store.addSet({ id: '__proto__', name: 'Set', variables: {} })).toEqual({
      ok: true,
      setId: '__proto__',
    });
    expect(store.getSet('__proto__')?.id).toBe('__proto__');
  });

  it('rejects malformed source text before setVariable writes or notifies', () => {
    const { ydoc, store } = freshStore();
    store.addSet({ id: 'set', name: 'Set', variables: {} });
    const before = stateOf(ydoc);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() =>
      store.setVariable(
        'set',
        'var-bad' as VariableId,
        numberVariable('var-bad', 'set', 'bad', '\uD800'),
      ),
    ).toThrow(PersistedVariableDecodeError);

    expect(stateOf(ydoc)).toEqual(before);
    expect(store.getVariable('var-bad' as VariableId)).toBeUndefined();
    expect(listener).not.toHaveBeenCalled();
  });

  it('prepares every addSet variable before persisting any set data', () => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);

    expect(() =>
      store.addSet({
        id: 'set',
        name: 'Set',
        variables: {
          good: numberVariable('good', 'set', 'good'),
          bad: {
            ...numberVariable('bad', 'set', 'bad'),
            value: {
              type: 'typography',
              parts: { fontSize: 12 },
            } as never,
            type: 'typography',
          },
        },
      }),
    ).toThrow(PersistedVariableDecodeError);

    expect(stateOf(ydoc)).toEqual(before);
    expect(store.getSet('set')).toBeUndefined();
  });

  it('rejects attached Yjs values before writing a variable record', () => {
    const { ydoc, store } = freshStore();
    store.addSet({ id: 'set', name: 'Set', variables: {} });
    const attachedDoc = new Y.Doc();
    const attached = attachedDoc.getMap('attached');
    const before = stateOf(ydoc);

    expect(() =>
      store.setVariable('set', 'var-y' as VariableId, {
        ...numberVariable('var-y', 'set', 'y'),
        value: { type: 'number', source: attached } as never,
      }),
    ).toThrow(PersistedVariableDecodeError);

    expect(stateOf(ydoc)).toEqual(before);
  });

  it.each([
    [
      'legacy variable shape',
      (store: VariableStore) =>
        store.addSet({
          id: 'next',
          name: 'Next',
          variables: {
            variable: {
              ...numberVariable('variable', 'next', 'path'),
              path: undefined,
            },
          },
        } as never),
    ],
    [
      'already-live variable identity',
      (store: VariableStore) =>
        store.addSet({
          id: 'next',
          name: 'Next',
          variables: { live: numberVariable('live', 'next', 'path') },
        }),
    ],
  ])('throws a typed frozen set-preparation error for %s', (_case, mutate) => {
    const { ydoc, store } = freshStore();
    store.addSet({
      id: 'existing',
      name: 'Existing',
      variables: { live: numberVariable('live', 'existing', 'live') },
    });
    const before = stateOf(ydoc);

    let caught: unknown;
    try {
      mutate(store);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'VariableSetPreparationFailed' });
    const typed = caught as Error & { failure: object };
    expect(typed.cause).toBe(typed.failure);
    expect(Object.isFrozen(typed.failure)).toBe(true);
    expect(stateOf(ydoc)).toEqual(before);
  });

  it('throws a typed frozen import validation error for invalid names', () => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);

    let caught: unknown;
    try {
      deserializeDtcgIntoVariableStore(store, {
        sets: { set: { name: '   ', variables: {} } },
        modes: {},
        collections: {},
        activeModes: {},
        setStatuses: {},
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      code: 'VariableImportValidationFailed',
      failure: { kind: 'InvalidName' },
    });
    const typed = caught as Error & { failure: object };
    expect(typed.cause).toBe(typed.failure);
    expect(Object.isFrozen(typed.failure)).toBe(true);
    expect(stateOf(ydoc)).toEqual(before);
  });

  it('preflights every deserialized set before the first store write', () => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);

    expect(() =>
      deserializeDtcgIntoVariableStore(store, {
        sets: {
          good: {
            name: 'Good',
            variables: { ok: { $type: 'number', $value: 1 } },
          },
          bad: {
            name: 'Bad',
            variables: { nope: { $type: 'string', $value: '\uD800' } },
          },
        },
        collections: {},
        modes: {},
        activeModes: {},
        setStatuses: {},
      }),
    ).toThrow(PersistedVariableDecodeError);

    expect(stateOf(ydoc)).toEqual(before);
    expect(store.getSets().size).toBe(0);
  });

  it('decodes a corrupt duplicate source before persisting a copy', () => {
    const { ydoc, ySets, store } = freshStore();
    store.addSet({
      id: 'set',
      name: 'Set',
      variables: { source: numberVariable('source', 'set', 'source') },
    });
    const yVariables = ySets.get('set')!.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>>;
    expect(() =>
      yVariables.get('source')!.set(VAR_VALUE, {
        type: 'number',
        source: '\uD800',
      }),
    ).toThrow(PersistedVariableDecodeError);
    const beforeDuplicate = stateOf(ydoc);

    expect(() =>
      store.duplicateVariableAsNew({
        variableId: 'source' as VariableId,
        destination: { setId: 'set', path: 'copy' },
      }),
    ).toThrow(PersistedVariableDecodeError);

    expect(stateOf(ydoc)).toEqual(beforeDuplicate);
    expect(yVariables.size).toBe(1);
  });

  it('materializes batch duplicates with fresh nested values at every level', () => {
    const { ySets, store } = freshStore();
    store.addSet({
      id: 'set',
      name: 'Set',
      variables: {
        source: {
          id: 'source' as VariableId,
          setId: 'set',
          path: 'source',
          name: 'source',
          type: 'color',
          value: {
            type: 'color',
            source: '#000000',
            modifier: {
              type: 'mix',
              value: '0.5',
              space: 'srgb',
              color: '#ffffff',
            },
          },
        },
      },
    });

    const result = store.duplicateVariablesBatch([
      {
        variableId: 'source' as VariableId,
        destination: { setId: 'set', path: 'copy' },
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const yVariables = ySets.get('set')!.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>>;
    const sourceValue = yVariables.get('source')!.get(VAR_VALUE) as Record<string, unknown>;
    const copyValue = yVariables.get(result.duplicates[0]!.variableId)!.get(VAR_VALUE) as Record<
      string,
      unknown
    >;
    expect(copyValue).not.toBe(sourceValue);
    expect(copyValue.modifier).not.toBe(sourceValue.modifier);

    const source = store.getVariable('source' as VariableId)!;
    const copy = store.getVariable(result.duplicates[0]!.variableId)!;
    expect(copy).not.toBe(source);
    expect(copy.value).not.toBe(source.value);
    expect((copy.value as { modifier?: object }).modifier).not.toBe(
      (source.value as { modifier?: object }).modifier,
    );
  });
});

describe('VariableStore import graph preflight', () => {
  it.each([
    [
      'sets',
      {
        sets: null,
        collections: {},
        modes: {},
        activeModes: {},
        setStatuses: {},
      },
    ],
    [
      'collections',
      {
        sets: {},
        collections: null,
        modes: {},
        activeModes: {},
        setStatuses: {},
      },
    ],
    [
      'modes',
      {
        sets: {},
        collections: {},
        modes: null,
        activeModes: {},
        setStatuses: {},
      },
    ],
    [
      'mode record',
      {
        sets: {},
        collections: {},
        modes: { mode: null },
        activeModes: {},
        setStatuses: {},
      },
    ],
    [
      'set statuses',
      {
        sets: {},
        collections: {},
        modes: {},
        activeModes: {},
        setStatuses: null,
      },
    ],
  ])('rejects malformed import %s containers through a typed boundary', (_label, data) => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);
    let caught: unknown;
    try {
      deserializeDtcgIntoVariableStore(store, data as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'VariableDataValidationError',
      code: 'VariableDataValidationFailed',
      failure: { reason: 'InvalidRelation' },
    });
    const typed = caught as Error & { failure: object };
    expect(typed.cause).toBe(typed.failure);
    expect(Object.isFrozen(typed.failure)).toBe(true);
    expect(stateOf(ydoc)).toEqual(before);
  });

  it.each([
    {
      label: 'non-string set name',
      data: {
        sets: { set: { name: 42, variables: {} } },
        collections: {},
        modes: {},
        activeModes: {},
        setStatuses: {},
      },
    },
    {
      label: 'invalid variable path',
      data: {
        sets: {
          set: {
            name: 'Set',
            variables: { '   ': { $type: 'number', $value: 1 } },
          },
        },
        collections: {},
        modes: {},
        activeModes: {},
        setStatuses: {},
      },
    },
  ])('rejects an import $label through the frozen validation boundary', ({ data }) => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);
    let caught: unknown;
    try {
      deserializeDtcgIntoVariableStore(store, data as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'VariableImportValidationError',
      code: 'VariableImportValidationFailed',
      failure: { kind: 'InvalidName' },
    });
    const typed = caught as Error & { failure: object };
    expect(typed.cause).toBe(typed.failure);
    expect(Object.isFrozen(typed.failure)).toBe(true);
    expect(Object.isFrozen(data)).toBe(false);
    expect(stateOf(ydoc)).toEqual(before);
  });

  it.each([
    {
      label: 'collection.modeIds',
      data: {
        sets: {},
        collections: {
          collection: { id: 'collection', name: 'Collection', modeIds: null },
        },
        modes: {},
        activeModes: {},
        setStatuses: {},
      },
      field: 'collection.modeIds',
    },
    {
      label: 'mode.selectedSets',
      data: {
        sets: {},
        collections: {},
        modes: {
          mode: {
            id: 'mode',
            name: 'Mode',
            group: 'Group',
            selectedSets: null,
          },
        },
        activeModes: {},
        setStatuses: {},
      },
      field: 'mode.selectedSets',
    },
  ])(
    'rejects nullable $label through a frozen typed boundary before any write',
    ({ data, field }) => {
      const { ydoc, store } = freshStore();
      const before = stateOf(ydoc);

      let caught: unknown;
      try {
        deserializeDtcgIntoVariableStore(store, data as never);
      } catch (error) {
        caught = error;
      }

      expect(caught).toMatchObject({
        name: 'VariableDataValidationError',
        code: 'VariableDataValidationFailed',
        failure: { reason: 'InvalidRelation', field },
      });
      const typed = caught as Error & { failure: object };
      expect(typed.cause).toBe(typed.failure);
      expect(Object.isFrozen(typed.failure)).toBe(true);
      expect(stateOf(ydoc)).toEqual(before);
    },
  );

  it.each([
    {
      label: 'collection mode',
      data: {
        sets: {},
        collections: {
          collection: {
            id: 'collection',
            name: 'Collection',
            modeIds: ['missing'],
          },
        },
        modes: {},
        activeModes: {},
        setStatuses: {},
      },
      relation: 'collection.modeIds',
    },
    {
      label: 'mode selected set',
      data: {
        sets: {},
        collections: {},
        modes: {
          mode: {
            id: 'mode',
            name: 'Mode',
            group: 'Group',
            selectedSets: [{ setId: 'missing', status: 'enabled' }],
          },
        },
        activeModes: {},
        setStatuses: {},
      },
      relation: 'mode.selectedSets',
    },
    {
      label: 'set status',
      data: {
        sets: { set: { name: 'Set', variables: {} } },
        collections: {},
        modes: {},
        activeModes: {},
        setStatuses: { set: 'invalid' },
      },
      relation: 'setStatuses',
    },
    {
      label: 'active mode membership',
      data: {
        sets: {},
        collections: {
          collection: { id: 'collection', name: 'Collection', modeIds: [] },
        },
        modes: {
          mode: { id: 'mode', name: 'Mode', group: 'Group', selectedSets: [] },
        },
        activeModes: { collection: 'mode' },
        setStatuses: {},
      },
      relation: 'activeModes.membership',
    },
  ])('rejects an invalid $label before any write', ({ data, relation }) => {
    const { ydoc, store } = freshStore();
    const before = stateOf(ydoc);

    expect(() => deserializeDtcgIntoVariableStore(store, data as never)).toThrow(
      expect.objectContaining({
        code: 'VariableImportReferenceFailed',
        relation,
      }),
    );

    expect(stateOf(ydoc)).toEqual(before);
    expect(store.getSets().size).toBe(0);
    expect(store.getVariableModes().size).toBe(0);
    expect(store.getVariableCollections().size).toBe(0);
  });

  it('applies a validated complete graph in one transaction and one rebuild per domain', () => {
    const rebuild = vi.fn();
    const { ydoc, store } = freshStore({ onOwnershipIndexRebuild: rebuild });
    const transactions = vi.fn();
    ydoc.on('afterTransaction', transactions);
    rebuild.mockClear();

    deserializeDtcgIntoVariableStore(store, {
      sets: {
        set: {
          name: 'Set',
          variables: { size: { $type: 'number', $value: 12 } },
        },
      },
      collections: {
        collection: { id: 'collection', name: 'Collection', modeIds: ['mode'] },
      },
      modes: {
        mode: {
          id: 'mode',
          name: 'Mode',
          group: 'Group',
          selectedSets: [{ setId: 'set', status: 'source' }],
        },
      },
      activeModes: { collection: 'mode' },
      setStatuses: { set: 'source' },
      metadata: { baseFontSize: 18 },
    });

    expect(transactions).toHaveBeenCalledTimes(1);
    expect(rebuild.mock.calls.map(([domain]) => domain).sort()).toEqual([
      'collections',
      'modes',
      'sets',
    ]);
    expect(store.getSetStatus('set')).toBe('source');
    expect(store.getActiveVariableModes().get('collection')).toBe('mode');
    expect(store.getBaseFontSize()).toBe(18);
  });

  it('freezes import-reference error context and exposes it as the cause', () => {
    const error = new VariableImportReferenceError('MissingReference', 'collection.modeIds', {
      collectionId: 'collection',
      modeId: 'missing',
    });
    expect(error.cause).toBe(error.failure);
    expect(Object.isFrozen(error.failure)).toBe(true);
    expect(Object.isFrozen(error.failure.context)).toBe(true);
    expect(() => {
      (error.failure.context as any).modeId = 'changed';
    }).toThrow();
  });
});

describe('VariableStore collision-safe identity allocation', () => {
  it('retries live and same-plan collisions without overwriting', () => {
    const generated = ['live', 'planned', 'planned', 'second'];
    const { store } = freshStore({
      variableIdGenerator: () => generated.shift() ?? 'unused',
    });
    store.addSet({
      id: 'set',
      name: 'Set',
      variables: {
        live: numberVariable('live', 'set', 'live'),
        first: numberVariable('first', 'set', 'first'),
        secondSource: numberVariable('secondSource', 'set', 'secondSource'),
      },
    });

    const result = store.duplicateVariablesBatch([
      {
        variableId: 'first' as VariableId,
        destination: { setId: 'set', path: 'first-copy' },
      },
      {
        variableId: 'secondSource' as VariableId,
        destination: { setId: 'set', path: 'second-copy' },
      },
    ]);

    expect(result).toMatchObject({
      ok: true,
      duplicates: [{ variableId: 'planned' }, { variableId: 'second' }],
    });
    expect(store.getSet('set')!.variables.size).toBe(5);
    expect(store.getVariable('live' as VariableId)?.path).toBe('live');
  });

  it('fails after 32 colliding attempts without persisting a copy', () => {
    const generator = vi.fn(() => 'live');
    const { ydoc, store } = freshStore({ variableIdGenerator: generator });
    store.addSet({
      id: 'set',
      name: 'Set',
      variables: {
        live: numberVariable('live', 'set', 'live'),
        source: numberVariable('source', 'set', 'source'),
      },
    });
    const before = stateOf(ydoc);

    expect(() =>
      store.duplicateVariableAsNew({
        variableId: 'source' as VariableId,
        destination: { setId: 'set', path: 'copy' },
      }),
    ).toThrow(expect.objectContaining({ code: 'VariableIdentityAllocationFailed' }));

    expect(generator).toHaveBeenCalledTimes(32);
    expect(stateOf(ydoc)).toEqual(before);
  });

  it('imports __proto__ as a safe own variable identity', () => {
    const { store } = freshStore({ variableIdGenerator: () => '__proto__' });

    deserializeDtcgIntoVariableStore(store, {
      sets: {
        safe: {
          name: 'Safe',
          variables: { token: { $type: 'number', $value: 1 } },
        },
      },
      collections: {},
      modes: {},
      activeModes: {},
      setStatuses: {},
    });

    const variables = store.getSet('safe')!.variables;
    expect(variables.has('__proto__' as VariableId)).toBe(true);
    expect(variables.get('__proto__' as VariableId)?.path).toBe('token');
  });
});

describe('VariableStore immutable ownership views', () => {
  it('publishes path-copy snapshots without changing old or unrelated set identities', () => {
    const { store } = freshStore();
    store.addSet({
      id: 'edited',
      name: 'Edited',
      variables: { source: numberVariable('source', 'edited', 'before') },
    });
    store.addSet({
      id: 'unrelated',
      name: 'Unrelated',
      variables: { other: numberVariable('other', 'unrelated', 'other') },
    });

    const beforeSets = store.getSets();
    const beforeEdited = beforeSets.get('edited')!;
    const beforeUnrelated = beforeSets.get('unrelated')!;
    const beforeVariables = beforeEdited.variables;

    expect(
      store.setVariable('edited', 'source' as VariableId, {
        ...beforeVariables.get('source' as VariableId)!,
        value: { type: 'number', source: '2' },
      }),
    ).toMatchObject({ ok: true });

    const afterSets = store.getSets();
    const afterEdited = afterSets.get('edited')!;
    expect(afterSets).not.toBe(beforeSets);
    expect(afterEdited).not.toBe(beforeEdited);
    expect(afterEdited.variables).not.toBe(beforeVariables);
    expect(afterSets.get('unrelated')).toBe(beforeUnrelated);
    expect(beforeVariables.get('source' as VariableId)?.value).toEqual({
      type: 'number',
      source: '1',
    });
    expect(afterEdited.variables.get('source' as VariableId)?.value).toEqual({
      type: 'number',
      source: '2',
    });
  });

  it('changes only the mode, collection, or active-mode snapshot that was edited', () => {
    const { store } = freshStore();
    store.addVariableMode({
      id: 'mode',
      name: 'Mode',
      group: 'Group',
      selectedSets: [],
    });
    store.addVariableCollection({
      id: 'collection',
      name: 'Collection',
      modeIds: ['mode'],
    });

    const initialModes = store.getVariableModes();
    const initialCollections = store.getVariableCollections();
    const initialActiveModes = store.getActiveVariableModes();
    store.setActiveVariableMode('collection', 'mode');
    const activeModes = store.getActiveVariableModes();
    expect(activeModes).not.toBe(initialActiveModes);
    expect(initialActiveModes.size).toBe(0);
    expect(activeModes.get('collection')).toBe('mode');
    expect(store.getVariableModes()).toBe(initialModes);
    expect(store.getVariableCollections()).toBe(initialCollections);

    store.updateVariableMode('mode', { name: 'Renamed mode' });
    const renamedModes = store.getVariableModes();
    expect(renamedModes).not.toBe(initialModes);
    expect(initialModes.get('mode')?.name).toBe('Mode');
    expect(renamedModes.get('mode')?.name).toBe('Renamed mode');
    expect(store.getVariableCollections()).toBe(initialCollections);
    expect(store.getActiveVariableModes()).toBe(activeModes);

    store.updateVariableCollection('collection', { name: 'Renamed collection' });
    expect(store.getVariableCollections()).not.toBe(initialCollections);
    expect(store.getVariableModes()).toBe(renamedModes);
    expect(store.getActiveVariableModes()).toBe(activeModes);
  });

  it('returns a runtime-frozen cached set order', () => {
    const { store } = freshStore();
    store.addSet({ id: 'first', name: 'First', variables: {} });
    store.addSet({ id: 'second', name: 'Second', variables: {} });

    const order = store.getSetOrder();
    expect(Object.isFrozen(order)).toBe(true);
    expect(() => (order as string[]).splice(0, 1)).toThrow();
    expect(store.getSetOrder()).toEqual(['first', 'second']);
  });

  it('freezes canonical shadows deeply and never exposes the owning maps', () => {
    const { store } = freshStore();
    store.addSet({
      id: 'set',
      name: 'Set',
      variables: { source: numberVariable('source', 'set', 'source') },
    });
    store.addVariableMode({
      id: 'mode',
      name: 'Mode',
      group: 'Group',
      selectedSets: [{ setId: 'set', status: 'enabled' }],
    });
    store.addVariableCollection({
      id: 'collection',
      name: 'Collection',
      modeIds: ['mode'],
    });
    store.setActiveVariableMode('collection', 'mode');

    const sets = store.getSets() as Map<string, unknown>;
    const set = store.getSet('set')!;
    const variables = set.variables as Map<VariableId, unknown>;
    const source = store.getVariable('source' as VariableId)!;
    const mode = store.getVariableMode('mode')!;
    const collection = store.getVariableCollection('collection')!;

    expect(() => sets.clear()).toThrow();
    expect((sets as unknown as { source?: Map<string, unknown> }).source).toBeUndefined();
    expect(Reflect.ownKeys(sets)).not.toContain('source');
    expect(() => Object.assign(sets, { source: new Map() })).toThrow();
    expect(() => {
      (set as any).name = 'mutated';
    }).toThrow();
    expect(Object.isFrozen(set)).toBe(true);
    expect(Object.isFrozen(variables)).toBe(true);
    expect(variables.set).toBeUndefined();
    expect(variables.delete).toBeUndefined();
    expect(variables.clear).toBeUndefined();
    expect(() => Object.assign(variables, { source: undefined })).toThrow();
    expect(() => {
      (source.value as any).source = '999';
    }).toThrow();
    expect(() =>
      (mode.selectedSets as ModeSetConfig[]).push({ setId: 'other', status: 'enabled' }),
    ).toThrow();
    expect(() => (collection.modeIds as string[]).push('other')).toThrow();
    expect(() => (store.getActiveVariableModes() as Map<string, string>).clear()).toThrow();
    expect(() => (store.getFlatContext() as Map<string, unknown>).clear()).toThrow();
    expect(() => (store.getEnabledPaths() as Set<string>).add('changed')).toThrow();
    const overrides = {
      collection: 'mode',
    };
    const overrideContext = store.getContextWithOverrides(overrides);
    expect(Object.isFrozen(overrideContext)).toBe(true);
    expect(() => (overrideContext.flatContext as Map<string, unknown>).clear()).toThrow();
    expect(() => (overrideContext.enabledPaths as Set<string>).clear()).toThrow();
    expect(Object.isFrozen(overrides)).toBe(false);
    overrides.collection = 'caller-can-still-edit';
    expect(store.getVariableLocation('source' as VariableId)).toMatchObject({
      kind: 'Found',
      location: { setId: 'set', path: 'source' },
    });
  });

  it('freezes duplicate set, collection, and mode name conflicts without freezing inputs', () => {
    const { store } = freshStore();
    store.addSet({ id: 'set-a', name: 'Duplicate set', variables: {} });
    store.addVariableCollection({
      id: 'collection-a',
      name: 'Duplicate collection',
      modeIds: [],
    });
    store.addVariableMode({
      id: 'mode-a',
      group: 'Duplicate group',
      name: 'Duplicate mode',
      selectedSets: [],
    });

    const setInput = { id: 'set-b', name: 'Duplicate set', variables: {} };
    const collectionInput = {
      id: 'collection-b',
      name: 'Duplicate collection',
      modeIds: [] as string[],
    };
    const modeInput = {
      id: 'mode-b',
      group: 'Duplicate group',
      name: 'Duplicate mode',
      selectedSets: [] as ModeSetConfig[],
    };
    const conflicts = [
      store.addSet(setInput),
      store.addVariableCollection(collectionInput),
      store.addVariableMode(modeInput),
    ];

    for (const conflict of conflicts) {
      expect(conflict.ok).toBe(false);
      expect(Object.isFrozen(conflict)).toBe(true);
      if (!conflict.ok && 'conflictingIds' in conflict) {
        expect(Object.isFrozen(conflict.conflictingIds)).toBe(true);
        expect(() => (conflict.conflictingIds as string[]).push('changed')).toThrow();
      }
    }
    expect(Object.isFrozen(setInput)).toBe(false);
    expect(Object.isFrozen(setInput.variables)).toBe(false);
    expect(Object.isFrozen(collectionInput)).toBe(false);
    expect(Object.isFrozen(collectionInput.modeIds)).toBe(false);
    expect(Object.isFrozen(modeInput)).toBe(false);
    expect(Object.isFrozen(modeInput.selectedSets)).toBe(false);
  });

  it('freezes location, conflict, and duplicate result records recursively', () => {
    const generated = ['copy-id', 'copy-batch'];
    const { store } = freshStore({
      variableIdGenerator: () => generated.shift() ?? 'unused',
    });
    store.addSet({
      id: 'set',
      name: 'Set',
      variables: { source: numberVariable('source', 'set', 'source') },
    });
    const location = store.getVariableLocation('source' as VariableId);
    expect(location.kind).toBe('Found');
    expect(Object.isFrozen(location)).toBe(true);
    if (location.kind === 'Found') {
      expect(Object.isFrozen(location.location)).toBe(true);
      expect(() => {
        (location.location as any).path = 'changed';
      }).toThrow();
    }

    const duplicate = store.duplicateVariableAsNew({
      variableId: 'source' as VariableId,
      destination: { setId: 'set', path: 'copy' },
    });
    expect(Object.isFrozen(duplicate)).toBe(true);

    const callerOwnedDestination = { setId: 'set', path: 'copy-2' };
    const batch = store.duplicateVariablesBatch([
      {
        variableId: 'source' as VariableId,
        destination: callerOwnedDestination,
      },
    ]);
    expect(batch.ok).toBe(true);
    expect(Object.isFrozen(batch)).toBe(true);
    if (batch.ok) {
      expect(Object.isFrozen(batch.duplicates[0])).toBe(true);
      expect(Object.isFrozen(batch.duplicates[0]!.location)).toBe(true);
    }
    expect(Object.isFrozen(callerOwnedDestination)).toBe(false);
    callerOwnedDestination.path = 'caller-can-still-edit';

    const conflict = store.duplicateVariableAsNew({
      variableId: 'source' as VariableId,
      destination: { setId: 'set', path: 'source' },
    });
    expect(conflict.ok).toBe(false);
    expect(Object.isFrozen(conflict)).toBe(true);
    if (!conflict.ok && conflict.reason === 'VariableNameConflict') {
      expect(Object.isFrozen(conflict.conflictingIds)).toBe(true);
      expect(() =>
        (conflict.conflictingIds as VariableId[]).push('changed' as VariableId),
      ).toThrow();
    }
    expect(store.getVariableAtPath('set', 'source')).toMatchObject({
      kind: 'Found',
      variableId: 'source',
    });
  });

  it('returns defensive read-only location and nested path indexes', () => {
    const { store } = freshStore();
    store.addSet({
      id: 'set',
      name: 'Set',
      variables: { source: numberVariable('source', 'set', 'source') },
    });

    const locationIndex = (store as any).getVariableLocationIndex?.() as
      | Map<VariableId, unknown>
      | undefined;
    const pathIndex = (store as any).getVariablePathIndex?.() as
      | Map<string, Map<string, unknown>>
      | undefined;
    expect(locationIndex).toBeDefined();
    expect(pathIndex).toBeDefined();
    expect(() => locationIndex!.clear()).toThrow();
    expect(() => pathIndex!.get('set')!.clear()).toThrow();

    store.renameVariable('source' as VariableId, 'source', 'renamed');
    const nextLocationIndex = (store as any).getVariableLocationIndex() as Map<
      VariableId,
      readonly { readonly path: string }[]
    >;
    const nextPathIndex = (store as any).getVariablePathIndex() as Map<
      string,
      Map<string, unknown>
    >;
    expect(nextLocationIndex).not.toBe(locationIndex);
    expect(nextPathIndex).not.toBe(pathIndex);
    expect((locationIndex!.get('source' as VariableId) as any)[0].path).toBe('source');
    expect(pathIndex!.get('set')!.has('source')).toBe(true);
    expect(nextLocationIndex.get('source' as VariableId)?.[0]?.path).toBe('renamed');
    expect(nextPathIndex.get('set')!.has('renamed')).toBe(true);
    expect(store.getVariableAtPath('set', 'source')).toMatchObject({
      kind: 'Missing',
    });
  });

  it('rebuilds only the ownership domain changed by each observer tick', () => {
    const rebuild = vi.fn();
    const { store } = freshStore({ onOwnershipIndexRebuild: rebuild });
    rebuild.mockClear();

    store.addVariableMode({
      id: 'mode',
      name: 'Mode',
      group: 'Group',
      selectedSets: [],
    });
    expect(rebuild.mock.calls.map(([domain]) => domain)).toEqual(['modes']);
    rebuild.mockClear();

    store.addVariableCollection({
      id: 'collection',
      name: 'Collection',
      modeIds: ['mode'],
    });
    expect(rebuild.mock.calls.map(([domain]) => domain)).toEqual(['collections']);
    rebuild.mockClear();

    store.addSet({ id: 'set', name: 'Set', variables: {} });
    expect(rebuild.mock.calls.map(([domain]) => domain)).toEqual(['sets']);
  });

  it('updates a single changed set without rescanning variables in other sets', () => {
    const rebuild = vi.fn();
    const { store } = freshStore({ onOwnershipIndexRebuild: rebuild });
    for (let index = 0; index < 100; index += 1) {
      const id = `set-${index}`;
      store.addSet({
        id,
        name: id,
        variables: {
          [`var-${index}`]: numberVariable(`var-${index}`, id, `path-${index}`),
        },
      });
    }
    rebuild.mockClear();

    store.setVariable(
      'set-50',
      'var-new' as VariableId,
      numberVariable('var-new', 'set-50', 'new'),
    );

    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild.mock.calls[0]?.[1]).toEqual({ variablesVisited: 1 });
  });

  it('keeps observer work constant for variable-level deltas in a 100k-variable set', () => {
    const ydoc = new Y.Doc();
    const ySets = ydoc.getMap<Y.Map<unknown>>('tokenSets');
    const ySet = new Y.Map<unknown>();
    const yVariables = new Y.Map<Y.Map<unknown>>();
    ySet.set(SYS_ID, 'large');
    ySet.set(SYS_NAME, 'Large');
    ySet.set(SYS_INDEX, 'a0');
    ySet.set(SET_VARIABLES, yVariables);
    ySets.set('large', ySet);
    ydoc.transact(() => {
      for (let index = 0; index < 100_000; index += 1) {
        const variable = new Y.Map<unknown>();
        // Two owners per path creates 50k conflict records; observer work must
        // still stay bounded because conflict sorting/materialization is lazy.
        variable.set(VAR_PATH, `path-${Math.floor(index / 2)}`);
        variable.set(VAR_TYPE, 'number');
        variable.set(VAR_VALUE, { type: 'number', source: String(index) });
        yVariables.set(`variable-${index}`, variable);
      }
    });

    const work = vi.fn();
    const yModes = ydoc.getMap<Y.Map<unknown>>('themes');
    const yCollections = ydoc.getMap<Y.Map<unknown>>('themeGroups');
    const store = Reflect.construct(VariableStore, [
      ydoc,
      ySets,
      yModes,
      yCollections,
      ydoc.getMap<string>('activeThemes'),
      ydoc.getMap<string>('tokenSetStatuses'),
      Symbol('test'),
      { onVariableStoreWork: work },
    ]) as VariableStore;

    const expectWork = (
      expected: Parameters<NonNullable<VariableStoreOptions['onVariableStoreWork']>>[0],
    ) => {
      expect(work).toHaveBeenCalledTimes(1);
      expect(work).toHaveBeenLastCalledWith(expected);
      work.mockClear();
    };

    expect(store.getEnabledPaths().has('path-25000')).toBe(false);
    work.mockClear();

    yVariables.get('variable-50000')!.set(VAR_VALUE, { type: 'number', source: 'changed' });
    expectWork({
      shadowVariablesDecoded: 1,
      ownershipVariablesChanged: 0,
      pathBucketsVisited: 0,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 0,
      flatVariablesVisited: 1,
    });
    work.mockClear();
    const afterValueEdit = store.getSet('large')!;
    expect(afterValueEdit.variables.get('variable-50000' as VariableId)?.value).toEqual({
      type: 'number',
      source: 'changed',
    });
    expect(work).not.toHaveBeenCalled();
    work.mockClear();
    expect(store.getSets().get('large')).toBe(afterValueEdit);
    expect(work).not.toHaveBeenCalled();
    expect(store.getEnabledPaths().has('path-25000')).toBe(false);
    expect(work).not.toHaveBeenCalled();

    const beforePathChange = store.getSet('large')!;
    yVariables.get('variable-50000')!.set(VAR_PATH, 'renamed');
    expectWork({
      shadowVariablesDecoded: 1,
      ownershipVariablesChanged: 1,
      pathBucketsVisited: 2,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 2,
      flatVariablesVisited: 2,
    });
    const afterPathChange = store.getSet('large')!;
    expect(afterPathChange).not.toBe(beforePathChange);
    expect(beforePathChange.variables.get('variable-50000' as VariableId)?.path).toBe('path-25000');
    expect(afterPathChange.variables.get('variable-50000' as VariableId)?.path).toBe('renamed');
    work.mockClear();

    const added = new Y.Map<unknown>();
    added.set(VAR_PATH, 'added');
    added.set(VAR_TYPE, 'number');
    added.set(VAR_VALUE, { type: 'number', source: '1' });
    yVariables.set('added', added);
    expectWork({
      shadowVariablesDecoded: 1,
      ownershipVariablesChanged: 1,
      pathBucketsVisited: 1,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 1,
      flatVariablesVisited: 1,
    });

    yVariables.delete('added');
    expectWork({
      shadowVariablesDecoded: 0,
      ownershipVariablesChanged: 1,
      pathBucketsVisited: 1,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 1,
      flatVariablesVisited: 1,
    });

    ySet.set(SYS_NAME, 'Renamed');
    expectWork({
      shadowVariablesDecoded: 0,
      ownershipVariablesChanged: 0,
      pathBucketsVisited: 0,
      entityNameBucketsVisited: 2,
      conflictBucketsVisited: 2,
      flatVariablesVisited: 0,
    });

    ySet.set(SYS_INDEX, 'b0');
    expectWork({
      shadowVariablesDecoded: 0,
      ownershipVariablesChanged: 0,
      pathBucketsVisited: 0,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 0,
      flatVariablesVisited: 0,
    });

    for (let index = 0; index < 2_000; index += 1) {
      yVariables.get(`variable-${index}`)!.set(VAR_VALUE, {
        type: 'number',
        source: `edited-${index}`,
      });
    }
    work.mockClear();
    const afterUnrelatedEdits = store.getSet('large')!;
    expect(afterUnrelatedEdits.variables.get('variable-99999' as VariableId)?.path).toBe(
      'path-49999',
    );
    expect(work).not.toHaveBeenCalled();
    store.destroy();
  }, 60_000);
});
