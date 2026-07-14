import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  deriveLegacyVariableId,
  encodeLegacyVariableIdentityInput,
  parseVariableId,
  PersistedVariableDecodeError,
  VariableExportConflictError,
  type VariableId,
  serializeVariableStore,
  VariableStore,
} from '@repo/engine/variables';
import { WorkspaceTesting } from '../../src/testing';
import {
  CURRENT_WORKSPACE_STORE_VERSION,
  WORKSPACE_MIGRATION_LIMITS,
  WorkspaceMigrationConcurrentModificationError,
  WorkspaceMigrationLimitError,
  WorkspaceSchemaVersionError,
  migrateVariableIdentityV2,
} from '../../src/migrations/variableIdentityV2';

const META = 'meta';
const SETS = 'sets';
const SET_VARIABLES = 'variables';
const STORE_VERSION = 'storeVersion';
const SYS_ID = 'sys:id';
const SYS_NAME = 'sys:name';
const SYS_INDEX = 'sys:index';
const SYS_VERSION = 'sys:version';
const VAR_PATH = 'path';
const VAR_TYPE = 'type';
const VAR_VALUE = 'value';

interface LegacyEntry {
  readonly setId: string;
  readonly setName?: string;
  readonly path: string;
  readonly source?: string;
}

function legacyVariable(path: string, source = path): Y.Map<unknown> {
  const variable = new Y.Map<unknown>();
  variable.set(VAR_TYPE, 'string');
  variable.set(VAR_VALUE, { type: 'string', source });
  return variable;
}

function canonicalVariable(path: string, source = path): Y.Map<unknown> {
  const variable = legacyVariable(path, source);
  variable.set(VAR_PATH, path);
  return variable;
}

function makeLegacyDoc(entries: readonly LegacyEntry[], version: unknown = 1): Y.Doc {
  const doc = new Y.Doc();
  doc.getMap<unknown>(META).set(STORE_VERSION, version);
  const sets = doc.getMap<Y.Map<unknown>>(SETS);
  for (const entry of entries) {
    let set = sets.get(entry.setId);
    if (!set) {
      set = new Y.Map<unknown>();
      set.set(SYS_ID, entry.setId);
      set.set(SYS_NAME, entry.setName ?? entry.setId);
      set.set(SYS_INDEX, entry.setId);
      set.set(SYS_VERSION, 1);
      set.set(SET_VARIABLES, new Y.Map<Y.Map<unknown>>());
      sets.set(entry.setId, set);
    }
    const variables = set.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>>;
    variables.set(entry.path, legacyVariable(entry.path, entry.source));
  }
  return doc;
}

function makeLegacyEmptySetDoc(setId = 'empty'): Y.Doc {
  const doc = new Y.Doc();
  doc.getMap<unknown>(META).set(STORE_VERSION, 1);
  const set = new Y.Map<unknown>();
  set.set(SYS_ID, setId);
  set.set(SYS_NAME, 'Empty');
  set.set(SYS_INDEX, setId);
  set.set(SYS_VERSION, 1);
  set.set(SET_VARIABLES, new Y.Map<Y.Map<unknown>>());
  doc.getMap<Y.Map<unknown>>(SETS).set(setId, set);
  return doc;
}

function requireSetRecord(doc: Y.Doc, setId: string): Y.Map<unknown> {
  const set = doc.getMap<Y.Map<unknown>>(SETS).get(setId);
  if (!set) throw new Error(`missing set ${setId}`);
  return set;
}

function encoded(doc: Y.Doc): Uint8Array {
  return Y.encodeStateAsUpdate(doc);
}

function stateVector(doc: Y.Doc): Uint8Array {
  return Y.encodeStateVector(doc);
}

function bytes(value: Uint8Array): number[] {
  return [...value];
}

function variableMap(doc: Y.Doc, setId: string): Y.Map<Y.Map<unknown>> {
  return doc
    .getMap<Y.Map<unknown>>(SETS)
    .get(setId)!
    .get(SET_VARIABLES) as Y.Map<Y.Map<unknown>>;
}

function requireVariableIdAtPath(doc: Y.Doc, setId: string, path: string): VariableId {
  const entry = [...variableMap(doc, setId)].find(
    ([, variable]) => variable.get(VAR_PATH) === path,
  );
  if (!entry) throw new Error(`missing variable at ${setId}/${path}`);
  return parseVariableId(entry[0]);
}

function requireVariableRecord(doc: Y.Doc, setId: string, key: string): Y.Map<unknown> {
  const record = variableMap(doc, setId).get(key);
  if (!record) throw new Error(`missing variable record ${setId}/${key}`);
  return record;
}

function requireSource(record: Y.Map<unknown>): string {
  const value = record.get(VAR_VALUE);
  if (!isRecord(value) || typeof value.source !== 'string') {
    throw new Error('variable value has no source');
  }
  return value.source;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function openCanonicalStore(doc: Y.Doc): VariableStore {
  return new VariableStore(
    doc,
    doc.getMap<Y.Map<unknown>>(SETS),
    doc.getMap<Y.Map<unknown>>('modes'),
    doc.getMap<Y.Map<unknown>>('collections'),
    doc.getMap<string>('activeModes'),
    doc.getMap<string>('setStatuses'),
    Symbol('test'),
  );
}

const wellFormedField = fc.array(
  fc.oneof(
    fc.integer({ min: 0, max: 0xd7ff }),
    fc.integer({ min: 0xe000, max: 0xffff }),
    fc.integer({ min: 0x10000, max: 0x10ffff }),
  ),
  { maxLength: 12 },
).map((codePoints) => String.fromCodePoint(...codePoints));

describe('workspace variable identity v2 migration', () => {
  it('uses Task 0.3 golden IDs and retains the full original path in each record', async () => {
    const doc = makeLegacyDoc([
      { setId: 'set-a', path: 'path.to.variable', source: 'hello' },
    ]);

    await migrateVariableIdentityV2(doc);

    const variables = variableMap(doc, 'set-a');
    const expectedId = 'var_R0EUwvlrI6pa-5zgnBSBWIw9c0vmBmsE2NdKRO2xgTw';
    expect(await deriveLegacyVariableId('set-a', 'path.to.variable')).toBe(expectedId);
    expect([...variables.keys()]).toEqual([expectedId]);
    expect(variables.get(expectedId)?.get(VAR_PATH)).toBe('path.to.variable');
    expect(openCanonicalStore(doc).getVariable(parseVariableId(expectedId))?.name).toBe(
      'path.to.variable',
    );
    expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(CURRENT_WORKSPACE_STORE_VERSION);
  });

  it('does not expose a mutable WorkspaceDoc before a late v1 persistence update migrates', async () => {
    const persisted = makeLegacyDoc([{ setId: 'late', path: 'from.persistence' }]);
    const update = encoded(persisted);

    const opened = WorkspaceTesting.openFromUpdate(
      { workspaceId: 'late-v1' },
      update,
    );
    let resolved = false;
    void opened.then(() => { resolved = true; });
    await Promise.resolve();
    expect(resolved).toBe(false);

    const workspace = await opened;
    expect(workspace.ydoc.getMap<unknown>(META).get(STORE_VERSION)).toBe(2);
    const id = await deriveLegacyVariableId('late', 'from.persistence');
    expect(workspace.variableStore.getVariableLocation(id)).toEqual({
      kind: 'Found',
      variableId: id,
      location: { setId: 'late', path: 'from.persistence' },
    });
    await workspace.destroy();
  });

  it('opens a fresh unversioned document directly at v2 only after hydration', async () => {
    const workspace = await WorkspaceTesting.open({ workspaceId: 'fresh-v2' });
    expect(workspace.ydoc.getMap<unknown>(META).get(STORE_VERSION)).toBe(2);
    await workspace.destroy();
  });

  it.each(['map', 'array', 'text'] as const)(
    'fails closed when an unversioned document has a populated unknown %s root',
    async (kind) => {
      const persisted = new Y.Doc();
      if (kind === 'map') persisted.getMap<unknown>('unknown-root').set('value', 1);
      if (kind === 'array') persisted.getArray<unknown>('unknown-root').push([1]);
      if (kind === 'text') persisted.getText('unknown-root').insert(0, 'value');

      await expect(WorkspaceTesting.openFromUpdate(
        { workspaceId: `unknown-${kind}` },
        encoded(persisted),
      )).rejects.toBeInstanceOf(WorkspaceSchemaVersionError);
    },
  );

  it.each([
    ['unversioned sets array', undefined, SETS, 'array'],
    ['unversioned meta text', undefined, META, 'text'],
    ['v1 pages text', 1, 'pages', 'text'],
    ['v2 sets array', 2, SETS, 'array'],
  ] as const)(
    'fails closed before runtime when persisted known root has wrong type: %s',
    async (_label, version, rootName, rootKind) => {
      const persisted = new Y.Doc();
      if (version !== undefined) {
        persisted.getMap<unknown>(META).set(STORE_VERSION, version);
      }
      if (rootKind === 'array') {
        persisted.getArray<unknown>(rootName).push(['evidence']);
      } else {
        persisted.getText(rootName).insert(0, 'evidence');
      }
      const before = encoded(persisted);
      const beforeVector = stateVector(persisted);

      const diagnostic = await WorkspaceTesting.inspectUpdateGate(
        { workspaceId: `wrong-root-${rootName}-${rootKind}-${String(version)}` },
        before,
      );

      expect(diagnostic.error).toBeInstanceOf(WorkspaceSchemaVersionError);
      expect(diagnostic.beforeGate).toEqual({
        pageObserverAttached: false,
        canvasObserverAttached: false,
        editingObserverAttached: false,
        undoInitialized: false,
        variableStoreInitialized: false,
      });
      expect(diagnostic.afterFailure).toEqual(diagnostic.beforeGate);
      expect(diagnostic.stateChanged).toBe(false);
      expect(diagnostic.stateVectorChanged).toBe(false);
      expect(bytes(encoded(persisted))).toEqual(bytes(before));
      expect(bytes(stateVector(persisted))).toEqual(bytes(beforeVector));
    },
  );

  it('attaches no mutable observers or undo before the gate and leaves none after failure', async () => {
    const persisted = makeLegacyDoc([{ setId: 's', path: 'valid-path' }], 3);

    const diagnostic = await WorkspaceTesting.inspectUpdateGate(
      { workspaceId: 'failed-gate-lifecycle' },
      encoded(persisted),
    );

    expect(diagnostic.error).toBeInstanceOf(Error);
    expect(diagnostic.beforeGate).toEqual({
      pageObserverAttached: false,
      canvasObserverAttached: false,
      editingObserverAttached: false,
      undoInitialized: false,
      variableStoreInitialized: false,
    });
    expect(diagnostic.afterFailure).toEqual(diagnostic.beforeGate);
    expect(diagnostic.stateChanged).toBe(false);
  });

  it.each([undefined, 0, 3, -1, '1', Number.NaN])(
    'fails closed for unknown, future, missing, or invalid version %s without mutation',
    async (version) => {
      const doc = makeLegacyDoc([{ setId: 's', path: 'a' }], version);
      if (version === undefined) doc.getMap<unknown>(META).delete(STORE_VERSION);
      const before = encoded(doc);
      const beforeVector = stateVector(doc);

      await expect(migrateVariableIdentityV2(doc)).rejects.toBeInstanceOf(WorkspaceSchemaVersionError);
      expect(bytes(encoded(doc))).toEqual(bytes(before));
      expect(bytes(stateVector(doc))).toEqual(bytes(beforeVector));
    },
  );

  it('aborts digest failure before any document or version mutation', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'a' }]);
    const before = encoded(doc);
    const deriveId = vi.fn(async (): Promise<VariableId> => {
      throw new Error('digest unavailable');
    });

    await expect(migrateVariableIdentityV2(doc, { deriveId })).rejects.toThrow('digest unavailable');
    expect(deriveId).toHaveBeenCalledOnce();
    expect(bytes(encoded(doc))).toEqual(bytes(before));
    expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(1);
  });

  it('rejects instead of overwriting a remote update received during digest planning', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'a', source: 'before' }]);
    const peer = new Y.Doc();
    Y.applyUpdate(peer, encoded(doc));
    const peerBase = stateVector(peer);
    let releaseDigest!: () => void;
    const digestBlocked = new Promise<void>((resolve) => { releaseDigest = resolve; });
    let digestStarted!: () => void;
    const started = new Promise<void>((resolve) => { digestStarted = resolve; });
    const deriveId = vi.fn(async (setId: string, path: string) => {
      digestStarted();
      await digestBlocked;
      return deriveLegacyVariableId(setId, path);
    });

    const migration = migrateVariableIdentityV2(doc, { deriveId });
    await started;
    requireVariableRecord(peer, 's', 'a').set(VAR_VALUE, { type: 'string', source: 'remote' });
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, peerBase));
    const afterRemote = encoded(doc);
    const afterRemoteVector = stateVector(doc);
    releaseDigest();

    await expect(migration).rejects.toBeInstanceOf(
      WorkspaceMigrationConcurrentModificationError,
    );
    expect(bytes(encoded(doc))).toEqual(bytes(afterRemote));
    expect(bytes(stateVector(doc))).toEqual(bytes(afterRemoteVector));
    expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(1);
    expect(requireSource(requireVariableRecord(doc, 's', 'a'))).toBe('remote');
  });

  it('rejects a remote delete-only transaction received during digest planning', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'a' }]);
    const peer = new Y.Doc();
    Y.applyUpdate(peer, encoded(doc));
    const peerBase = stateVector(peer);
    let releaseDigest!: () => void;
    const digestBlocked = new Promise<void>((resolve) => { releaseDigest = resolve; });
    let digestStarted!: () => void;
    const started = new Promise<void>((resolve) => { digestStarted = resolve; });
    const migration = migrateVariableIdentityV2(doc, {
      deriveId: async (setId, path) => {
        digestStarted();
        await digestBlocked;
        return deriveLegacyVariableId(setId, path);
      },
    });
    await started;
    const beforeDeleteVector = stateVector(doc);
    variableMap(peer, 's').delete('a');
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, peerBase));
    expect(bytes(stateVector(doc))).toEqual(bytes(beforeDeleteVector));
    const deletedFullUpdate = encoded(doc);
    releaseDigest();

    await expect(migration).rejects.toBeInstanceOf(
      WorkspaceMigrationConcurrentModificationError,
    );
    expect(variableMap(doc, 's').has('a')).toBe(false);
    expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(1);
    expect(bytes(encoded(doc))).toEqual(bytes(deletedFullUpdate));
    const witness = new Y.Doc();
    Y.applyUpdate(witness, deletedFullUpdate);
    expect(variableMap(witness, 's').has('a')).toBe(false);
  });

  it('rejects when another tab advances the store version during digest planning', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'a' }]);
    let releaseDigest!: () => void;
    const digestBlocked = new Promise<void>((resolve) => { releaseDigest = resolve; });
    let digestStarted!: () => void;
    const started = new Promise<void>((resolve) => { digestStarted = resolve; });
    const migration = migrateVariableIdentityV2(doc, {
      deriveId: async (setId, path) => {
        digestStarted();
        await digestBlocked;
        return deriveLegacyVariableId(setId, path);
      },
    });
    await started;
    doc.getMap<unknown>(META).set(STORE_VERSION, 2);
    const afterAdvance = encoded(doc);
    const afterAdvanceVector = stateVector(doc);
    releaseDigest();

    await expect(migration).rejects.toBeInstanceOf(
      WorkspaceMigrationConcurrentModificationError,
    );
    expect(bytes(encoded(doc))).toEqual(bytes(afterAdvance));
    expect(bytes(stateVector(doc))).toEqual(bytes(afterAdvanceVector));
    expect(variableMap(doc, 's').has('a')).toBe(true);
  });

  it.each([
    ['sets', { maxSets: 2 }, { maxSets: 1 }, () => makeLegacyDoc([
      { setId: 's', path: 'a' }, { setId: 't', path: 'b' },
    ])],
    ['variables', { maxVariables: 2 }, { maxVariables: 1 }, () => makeLegacyDoc([
      { setId: 's', path: 'a' }, { setId: 's', path: 'b' },
    ])],
    ['utf8Bytes', { maxUtf8Bytes: 7 }, { maxUtf8Bytes: 6 }, () => makeLegacyEmptySetDoc('s')],
    ['valueNodes', { maxValueNodes: 3 }, { maxValueNodes: 2 }, () => makeLegacyDoc([{ setId: 's', path: 'a' }])],
    ['depth', { maxValueDepth: 2 }, { maxValueDepth: 1 }, () => makeLegacyDoc([{ setId: 's', path: 'a' }])],
  ] as const)(
    'enforces the exact %s migration budget boundary',
    async (kind, atBoundary, beyondBoundary, makeDoc) => {
      await expect(migrateVariableIdentityV2(makeDoc(), { limits: atBoundary })).resolves.toBeUndefined();
      const beyond = makeDoc();
      const before = encoded(beyond);
      await expect(migrateVariableIdentityV2(beyond, { limits: beyondBoundary })).rejects.toMatchObject({
        name: 'WorkspaceMigrationLimitError',
        kind,
      });
      expect(bytes(encoded(beyond))).toEqual(bytes(before));
    },
  );

  it('rejects deeply nested data with a typed depth limit instead of recursive overflow', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'deep' }]);
    let nested: unknown = 'leaf';
    for (let depth = 0; depth < 2_000; depth += 1) nested = [nested];
    requireVariableRecord(doc, 's', 'deep').set(VAR_VALUE, nested);

    await expect(migrateVariableIdentityV2(doc, {
      limits: { maxValueDepth: 32 },
    })).rejects.toBeInstanceOf(WorkspaceMigrationLimitError);
  });

  it('bounds digest concurrency while preserving deterministic output order', async () => {
    const doc = makeLegacyDoc(Array.from({ length: 8 }, (_, index) => ({
      setId: 's', path: `v${index}`,
    })));
    let active = 0;
    let maxActive = 0;
    const deriveId = vi.fn(async (setId: string, path: string) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      active -= 1;
      return deriveLegacyVariableId(setId, path);
    });

    await migrateVariableIdentityV2(doc, {
      deriveId,
      limits: { digestConcurrency: 2 },
    });

    expect(maxActive).toBe(2);
    expect([...variableMap(doc, 's').keys()]).toEqual(
      [...variableMap(doc, 's').keys()].sort(),
    );
    expect(WORKSPACE_MIGRATION_LIMITS.digestConcurrency).toBeGreaterThanOrEqual(4);
  });

  it('rejects digest concurrency overrides above the production bound', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'a' }]);
    await expect(migrateVariableIdentityV2(doc, {
      limits: { digestConcurrency: WORKSPACE_MIGRATION_LIMITS.digestConcurrency + 1 },
    })).rejects.toThrow(TypeError);
    expect(doc.getMap(META).get(STORE_VERSION)).toBe(1);
  });

  it.each(Object.entries(WORKSPACE_MIGRATION_LIMITS))(
    'rejects a %s override above its frozen production ceiling',
    async (field, productionValue) => {
      const doc = makeLegacyDoc([{ setId: 's', path: 'a' }]);
      await expect(migrateVariableIdentityV2(doc, {
        limits: { [field]: productionValue + 1 },
      })).rejects.toThrow(TypeError);
      expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(1);
    },
  );

  it.each(Object.keys(WORKSPACE_MIGRATION_LIMITS))(
    'rejects non-positive %s overrides before planning',
    async (field) => {
      const doc = makeLegacyDoc([{ setId: 's', path: 'a' }]);
      await expect(migrateVariableIdentityV2(doc, {
        limits: { [field]: 0 },
      })).rejects.toThrow(TypeError);
      expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(1);
    },
  );

  it.each([
    ['missing sys:id', (set: Y.Map<unknown>) => set.delete(SYS_ID)],
    ['non-string sys:id', (set: Y.Map<unknown>) => set.set(SYS_ID, 42)],
    ['mismatched sys:id', (set: Y.Map<unknown>) => set.set(SYS_ID, 'other')],
    ['missing sys:name', (set: Y.Map<unknown>) => set.delete(SYS_NAME)],
    ['non-string sys:name', (set: Y.Map<unknown>) => set.set(SYS_NAME, 42)],
    ['missing sys:index', (set: Y.Map<unknown>) => set.delete(SYS_INDEX)],
    ['non-string sys:index', (set: Y.Map<unknown>) => set.set(SYS_INDEX, 42)],
    ['missing sys:version', (set: Y.Map<unknown>) => set.delete(SYS_VERSION)],
    ['non-number sys:version', (set: Y.Map<unknown>) => set.set(SYS_VERSION, '1')],
    ['unsupported sys:version', (set: Y.Map<unknown>) => set.set(SYS_VERSION, 2)],
    ['missing variables map', (set: Y.Map<unknown>) => set.delete(SET_VARIABLES)],
    ['wrong variables container', (set: Y.Map<unknown>) => {
      const variables = new Y.Array<unknown>();
      variables.push(['not-a-map']);
      set.set(SET_VARIABLES, variables);
    }],
  ])('rejects malformed metadata on an empty v1 set: %s', async (_label, mutate) => {
    const doc = makeLegacyEmptySetDoc();
    mutate(requireSetRecord(doc, 'empty'));
    const before = encoded(doc);
    const beforeVector = stateVector(doc);
    const deriveId = vi.fn(deriveLegacyVariableId);

    await expect(migrateVariableIdentityV2(doc, { deriveId })).rejects.toBeInstanceOf(
      Error,
    );

    expect(deriveId).not.toHaveBeenCalled();
    expect(bytes(encoded(doc))).toEqual(bytes(before));
    expect(bytes(stateVector(doc))).toEqual(bytes(beforeVector));
    expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(1);
  });

  it.each([
    ['missing', (set: Y.Map<unknown>) => set.delete(SYS_ID)],
    ['mismatched', (set: Y.Map<unknown>) => set.set(SYS_ID, 'different')],
  ])('rejects a populated v1 set with %s identity before digest planning', async (_label, mutate) => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'token' }]);
    mutate(requireSetRecord(doc, 's'));
    const before = encoded(doc);
    const beforeVector = stateVector(doc);
    const deriveId = vi.fn(deriveLegacyVariableId);

    await expect(migrateVariableIdentityV2(doc, { deriveId })).rejects.toBeInstanceOf(
      Error,
    );

    expect(deriveId).not.toHaveBeenCalled();
    expect(bytes(encoded(doc))).toEqual(bytes(before));
    expect(bytes(stateVector(doc))).toEqual(bytes(beforeVector));
    expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(1);
  });

  it('rejects a non-map v1 set record atomically', async () => {
    const doc = makeLegacyEmptySetDoc();
    const sets = doc.getMap<unknown>(SETS);
    const malformed = new Y.Array<unknown>();
    malformed.push(['not-a-set-map']);
    sets.set('empty', malformed);
    const before = encoded(doc);
    const beforeVector = stateVector(doc);

    await expect(migrateVariableIdentityV2(doc)).rejects.toBeInstanceOf(Error);

    expect(bytes(encoded(doc))).toEqual(bytes(before));
    expect(bytes(stateVector(doc))).toEqual(bytes(beforeVector));
    expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(1);
  });

  it('migrates a valid empty v1 set without inventing or dropping metadata', async () => {
    const doc = makeLegacyEmptySetDoc();

    await migrateVariableIdentityV2(doc);

    const set = requireSetRecord(doc, 'empty');
    expect(set.get(SYS_ID)).toBe('empty');
    expect(set.get(SYS_NAME)).toBe('Empty');
    expect(set.get(SYS_INDEX)).toBe('empty');
    expect(set.get(SYS_VERSION)).toBe(1);
    const variables = set.get(SET_VARIABLES);
    expect(variables).toBeInstanceOf(Y.Map);
    if (!(variables instanceof Y.Map)) throw new Error('expected variables map');
    expect(variables.size).toBe(0);
    expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(2);
  });

  it('aborts malformed UTF-16 validation before mutation', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: '\ud800' }]);
    const before = encoded(doc);

    await expect(migrateVariableIdentityV2(doc)).rejects.toThrow(
      'originalPath must be well-formed UTF-16',
    );
    expect(bytes(encoded(doc))).toEqual(bytes(before));
  });

  it('aborts framing overflow/validation failures before mutation', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'a' }]);
    const before = encoded(doc);

    await expect(migrateVariableIdentityV2(doc, {
      encodeIdentityInput: () => { throw new RangeError('path UTF-8 byte length exceeds uint32 framing'); },
    })).rejects.toThrow('exceeds uint32 framing');
    expect(bytes(encoded(doc))).toEqual(bytes(before));
  });

  it('aborts a derived-ID collision with different canonical source bytes without merging', async () => {
    const doc = makeLegacyDoc([
      { setId: 's1', path: 'same' },
      { setId: 's2', path: 'same' },
    ]);
    const before = encoded(doc);
    const deriveId = vi.fn(async () => parseVariableId('var_forced_collision'));

    await expect(migrateVariableIdentityV2(doc, { deriveId })).rejects.toThrow(
      'derived variable ID collision',
    );
    expect(bytes(encoded(doc))).toEqual(bytes(before));
    expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(1);
  });

  it('does not lose a legacy entry whose path equals another entry derived ID', async () => {
    const firstPath = 'a';
    const firstId = await deriveLegacyVariableId('s', firstPath);
    const doc = makeLegacyDoc([
      { setId: 's', path: firstPath, source: 'first' },
      { setId: 's', path: firstId, source: 'second' },
    ]);
    const secondId = await deriveLegacyVariableId('s', firstId);

    await migrateVariableIdentityV2(doc);

    const variables = variableMap(doc, 's');
    expect(variables.size).toBe(2);
    expect([...variables.keys()].sort()).toEqual([firstId, secondId].sort());
    expect(requireSource(requireVariableRecord(doc, 's', firstId))).toBe('first');
    expect(requireSource(requireVariableRecord(doc, 's', secondId))).toBe('second');
  });

  it('property: legacy path-to-derived-ID overlap preserves cardinality in every insertion order', async () => {
    await fc.assert(fc.asyncProperty(wellFormedField, async (candidate) => {
      const firstPath = candidate || 'a';
      const firstId = await deriveLegacyVariableId('s', firstPath);
      const entries = [
        { setId: 's', path: firstPath, source: 'first' },
        { setId: 's', path: firstId, source: 'second' },
      ] as const;
      for (const order of [entries, [...entries].reverse()]) {
        const doc = makeLegacyDoc(order);
        await migrateVariableIdentityV2(doc);
        const variables = variableMap(doc, 's');
        expect(variables.size).toBe(2);
        expect(new Set([...variables.values()].map(
          (variable) => requireSource(variable),
        ))).toEqual(new Set(['first', 'second']));
      }
    }), { numRuns: 40 });
  });

  it('rejects attached nested Yjs values before mutation and remains byte/state-vector atomic', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'nested' }]);
    const record = requireVariableRecord(doc, 's', 'nested');
    const nested = new Y.Map<unknown>();
    nested.set('source', 'attached');
    record.set(VAR_VALUE, nested);
    const before = encoded(doc);
    const beforeVector = stateVector(doc);

    await expect(migrateVariableIdentityV2(doc)).rejects.toThrow('attached Yjs value');

    expect(bytes(encoded(doc))).toEqual(bytes(before));
    expect(bytes(stateVector(doc))).toEqual(bytes(beforeVector));
    expect(doc.getMap<unknown>(META).get(STORE_VERSION)).toBe(1);
  });

  it('rejects malformed composite parts in v1 before digest planning', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'shadow' }]);
    const record = requireVariableRecord(doc, 's', 'shadow');
    record.set(VAR_TYPE, 'boxShadow');
    record.set(VAR_VALUE, { type: 'boxShadow', parts: null });
    const before = encoded(doc);
    const deriveId = vi.fn(deriveLegacyVariableId);

    await expect(migrateVariableIdentityV2(doc, { deriveId })).rejects.toBeInstanceOf(
      PersistedVariableDecodeError,
    );
    expect(deriveId).not.toHaveBeenCalled();
    expect(bytes(encoded(doc))).toEqual(bytes(before));
  });

  it('rejects malformed v2 records before runtime attachment or resolver access', async () => {
    const persisted = makeLegacyDoc([{ setId: 's', path: 'shadow' }]);
    await migrateVariableIdentityV2(persisted);
    const id = requireVariableIdAtPath(persisted, 's', 'shadow');
    const record = requireVariableRecord(persisted, 's', id);
    record.set(VAR_TYPE, 'boxShadow');
    record.set(VAR_VALUE, { type: 'boxShadow', parts: null });

    const diagnostic = await WorkspaceTesting.inspectUpdateGate(
      { workspaceId: 'malformed-v2-decoder' },
      encoded(persisted),
    );

    expect(diagnostic.error).toBeInstanceOf(PersistedVariableDecodeError);
    expect(diagnostic.afterFailure.variableStoreInitialized).toBe(false);
    expect(diagnostic.afterFailure.undoInitialized).toBe(false);
    expect(diagnostic.stateChanged).toBe(false);
  });

  it('migrates valid deeply nested plain variable values without losing types', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'shadow.card' }]);
    const record = requireVariableRecord(doc, 's', 'shadow.card');
    const value = {
      type: 'boxShadow',
      parts: [{
        type: 'dropShadow',
        color: '{color.shadow}',
        x: '0',
        y: '4',
        blur: '12',
        spread: '0',
        blendMode: 'multiply',
      }],
    };
    record.set(VAR_TYPE, 'boxShadow');
    record.set(VAR_VALUE, value);

    await migrateVariableIdentityV2(doc);

    const id = await deriveLegacyVariableId('s', 'shadow.card');
    expect(variableMap(doc, 's').get(id)?.get(VAR_VALUE)).toEqual(value);
  });

  it('is byte/state-vector idempotent and emits no observer-visible write when reopened at v2', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'a' }]);
    await migrateVariableIdentityV2(doc);
    const before = encoded(doc);
    const beforeVector = stateVector(doc);
    const updates: Uint8Array[] = [];
    doc.on('update', (update: Uint8Array) => updates.push(update));

    await migrateVariableIdentityV2(doc);

    expect(bytes(encoded(doc))).toEqual(bytes(before));
    expect(bytes(stateVector(doc))).toEqual(bytes(beforeVector));
    expect(updates).toEqual([]);
  });

  it('finishes the recognized safe partial shape deterministically', async () => {
    const doc = makeLegacyDoc([
      { setId: 's', path: 'already' },
      { setId: 's', path: 'legacy' },
    ]);
    const alreadyId = await deriveLegacyVariableId('s', 'already');
    const variables = variableMap(doc, 's');
    variables.delete('already');
    variables.set(alreadyId, canonicalVariable('already'));

    await migrateVariableIdentityV2(doc);

    const legacyId = await deriveLegacyVariableId('s', 'legacy');
    const migratedVariables = variableMap(doc, 's');
    expect([...migratedVariables.keys()].sort()).toEqual([alreadyId, legacyId].sort());
    expect(migratedVariables.get(alreadyId)?.get(VAR_PATH)).toBe('already');
    expect(migratedVariables.get(legacyId)?.get(VAR_PATH)).toBe('legacy');
  });

  it('rejects unsafe mixed key/path metadata without mutation', async () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'legacy' }]);
    const variables = variableMap(doc, 's');
    variables.set('not-the-derived-id', canonicalVariable('different'));
    const before = encoded(doc);

    await expect(migrateVariableIdentityV2(doc)).rejects.toThrow('unsafe partially migrated variable');
    expect(bytes(encoded(doc))).toEqual(bytes(before));
  });

  it('keeps duplicate visible paths in different sets as distinct stable IDs', async () => {
    const doc = makeLegacyDoc([
      { setId: 'light', path: 'color.background' },
      { setId: 'dark', path: 'color.background' },
    ]);

    await migrateVariableIdentityV2(doc);

    const lightId = [...variableMap(doc, 'light').keys()][0]!;
    const darkId = [...variableMap(doc, 'dark').keys()][0]!;
    expect(lightId).not.toBe(darkId);
    expect(variableMap(doc, 'light').get(lightId)?.get(VAR_PATH)).toBe('color.background');
    expect(variableMap(doc, 'dark').get(darkId)?.get(VAR_PATH)).toBe('color.background');
  });

  it('canonical VariableStore rejects a legacy path-keyed map', () => {
    const doc = makeLegacyDoc([{ setId: 's', path: 'legacy.path' }]);
    expect(() => openCanonicalStore(doc)).toThrow('Invalid persisted variable');
  });

  it('derived location lookup is total for zero, one, and many with deterministic ordering', async () => {
    const doc = makeLegacyDoc([{ setId: 'z', path: 'one' }]);
    await migrateVariableIdentityV2(doc);
    const id = requireVariableIdAtPath(doc, 'z', 'one');
    const duplicate = canonicalVariable('two');
    const setA = new Y.Map<unknown>();
    setA.set(SYS_ID, 'a');
    setA.set(SYS_NAME, 'A');
    setA.set(SYS_INDEX, 'a');
    setA.set(SYS_VERSION, 1);
    const varsA = new Y.Map<Y.Map<unknown>>();
    varsA.set(id, duplicate);
    setA.set(SET_VARIABLES, varsA);
    doc.getMap<Y.Map<unknown>>(SETS).set('a', setA);
    const store = openCanonicalStore(doc);

    expect(store.getVariableLocation(parseVariableId('var_missing'))).toEqual({
      kind: 'Missing',
      variableId: 'var_missing',
    });
    expect(store.getVariableLocation(id)).toEqual({
      kind: 'VariableLocationConflict',
      variableId: id,
      locations: [
        { setId: 'a', path: 'two' },
        { setId: 'z', path: 'one' },
      ],
    });

    varsA.delete(id);
    expect(store.getVariableLocation(id)).toEqual({
      kind: 'Found',
      variableId: id,
      location: { setId: 'z', path: 'one' },
    });
  });

  it('blocks edit, resolution, and export while an ID has multiple locations', async () => {
    const doc = makeLegacyDoc([{ setId: 'a', path: 'one', source: 'first' }]);
    await migrateVariableIdentityV2(doc);
    const id = requireVariableIdAtPath(doc, 'a', 'one');
    const setB = new Y.Map<unknown>();
    setB.set(SYS_ID, 'b');
    setB.set(SYS_NAME, 'B');
    setB.set(SYS_INDEX, 'b');
    setB.set(SYS_VERSION, 1);
    const varsB = new Y.Map<Y.Map<unknown>>();
    varsB.set(id, canonicalVariable('two', 'second'));
    setB.set(SET_VARIABLES, varsB);
    doc.getMap<Y.Map<unknown>>(SETS).set('b', setB);
    const store = openCanonicalStore(doc);

    expect(store.setVariable('a', id, {
      id,
      setId: 'a',
      path: 'edited',
      name: 'edited',
      type: 'string',
      value: { type: 'string', source: 'changed' },
    })).toEqual({ ok: false, reason: 'VariableLocationConflict' });
    expect(variableMap(doc, 'a').get(id)?.get(VAR_PATH)).toBe('one');
    expect(store.resolve('one')).toBeUndefined();
    expect(store.resolve('two')).toBeUndefined();
    expect(() => serializeVariableStore(store)).toThrow('VariableLocationConflict');
  });

  it('detects a remote same-set path conflict deterministically and blocks every ID mutation lane', async () => {
    const doc = makeLegacyDoc([
      { setId: 'same', path: 'first', source: 'one' },
      { setId: 'same', path: 'second', source: 'two' },
      { setId: 'destination', path: 'free', source: 'free' },
    ]);
    await migrateVariableIdentityV2(doc);
    variableMap(doc, 'destination').clear();
    const ids = [...variableMap(doc, 'same').keys()].map(parseVariableId).sort();
    const [firstId, conflictingId] = ids;
    if (!firstId || !conflictingId) throw new Error('expected two conflicting IDs');
    const store = openCanonicalStore(doc);

    const secondId = requireVariableIdAtPath(doc, 'same', 'second');
    variableMap(doc, 'same').get(secondId)?.set(VAR_PATH, 'first');

    expect(store.getVariableAtPath('same', 'first')).toEqual({
      kind: 'VariablePathConflict',
      setId: 'same',
      path: 'first',
      variableIds: ids,
    });
    expect(store.getVariable(firstId)).toBeUndefined();
    expect(store.getVariable(conflictingId)).toBeUndefined();
    expect(store.resolve('first')).toBeUndefined();
    expect(store.setVariable('same', firstId, {
      id: firstId,
      setId: 'same',
      path: 'first',
      name: 'first',
      type: 'string',
      value: { type: 'string', source: 'edited' },
    })).toEqual({ ok: false, reason: 'VariablePathConflict', conflictingIds: ids });
    expect(store.renameVariable(firstId, 'first', 'renamed')).toEqual({
      ok: false,
      reason: 'VariablePathConflict',
      conflictingIds: ids,
    });
    expect(store.moveVariable({
      variableId: firstId,
      expectedSource: { setId: 'same', path: 'first' },
      destination: { setId: 'destination', path: 'moved' },
    })).toEqual({ ok: false, reason: 'VariablePathConflict', conflictingIds: ids });
    expect(store.duplicateVariableAsNew({
      variableId: firstId,
      destination: { setId: 'destination', path: 'copy' },
    })).toEqual({ ok: false, reason: 'VariablePathConflict', conflictingIds: ids });
    expect(store.removeVariable(firstId)).toEqual({
      kind: 'VariablePathConflict',
      setId: 'same',
      path: 'first',
      variableIds: ids,
    });
    expect(() => serializeVariableStore(store)).toThrow(VariableExportConflictError);
    expect(() => serializeVariableStore(store)).toThrow(
      expect.objectContaining({ kind: 'VariablePathConflict' }),
    );
    expect(variableMap(doc, 'same').size).toBe(2);
  });

  it('rejects occupied same-set destinations locally while allowing the same path across sets', async () => {
    const doc = makeLegacyDoc([
      { setId: 'a', path: 'occupied' },
      { setId: 'a', path: 'movable' },
      { setId: 'b', path: 'placeholder' },
    ]);
    await migrateVariableIdentityV2(doc);
    variableMap(doc, 'b').clear();
    const occupied = requireVariableIdAtPath(doc, 'a', 'occupied');
    const movable = requireVariableIdAtPath(doc, 'a', 'movable');
    const newcomer = parseVariableId('var_newcomer');
    const store = openCanonicalStore(doc);

    expect(store.setVariable('a', newcomer, {
      id: newcomer,
      setId: 'a',
      path: 'occupied',
      name: 'occupied',
      type: 'string',
      value: { type: 'string', source: 'new' },
    })).toEqual({
      ok: false,
      reason: 'VariablePathConflict',
      conflictingIds: [occupied],
    });
    expect(store.renameVariable(movable, 'movable', 'occupied')).toEqual({
      ok: false,
      reason: 'VariablePathConflict',
      conflictingIds: [occupied],
    });
    expect(store.moveVariable({
      variableId: movable,
      expectedSource: { setId: 'a', path: 'movable' },
      destination: { setId: 'a', path: 'occupied' },
    })).toEqual({
      ok: false,
      reason: 'VariablePathConflict',
      conflictingIds: [occupied],
    });
    expect(store.duplicateVariableAsNew({
      variableId: movable,
      destination: { setId: 'a', path: 'occupied' },
    })).toEqual({
      ok: false,
      reason: 'VariablePathConflict',
      conflictingIds: [occupied],
    });
    expect(variableMap(doc, 'a').has(newcomer)).toBe(false);
    expect(variableMap(doc, 'a').get(movable)?.get(VAR_PATH)).toBe('movable');

    expect(store.setVariable('b', newcomer, {
      id: newcomer,
      setId: 'b',
      path: 'occupied',
      name: 'occupied',
      type: 'string',
      value: { type: 'string', source: 'other-set' },
    })).toEqual({ ok: true });
    expect(store.getVariableAtPath('a', 'occupied')).toEqual({
      kind: 'Found', setId: 'a', path: 'occupied', variableId: occupied,
    });
    expect(store.getVariableAtPath('b', 'occupied')).toEqual({
      kind: 'Found', setId: 'b', path: 'occupied', variableId: newcomer,
    });
  });

  it('moves with an ID-preserving source precondition and never copies on stale source', async () => {
    const doc = makeLegacyDoc([
      { setId: 'source', path: 'old.path' },
      { setId: 'destination', path: 'placeholder' },
    ]);
    await migrateVariableIdentityV2(doc);
    const id = requireVariableIdAtPath(doc, 'source', 'old.path');
    variableMap(doc, 'destination').clear();
    const store = openCanonicalStore(doc);

    expect(store.moveVariable({
      variableId: id,
      expectedSource: { setId: 'source', path: 'stale.path' },
      destination: { setId: 'destination', path: 'new.path' },
    })).toEqual({ ok: false, reason: 'StaleSource' });
    expect(variableMap(doc, 'source').has(id)).toBe(true);
    expect(variableMap(doc, 'destination').has(id)).toBe(false);

    expect(store.moveVariable({
      variableId: id,
      expectedSource: { setId: 'source', path: 'old.path' },
      destination: { setId: 'destination', path: 'new.path' },
    })).toEqual({
      ok: true,
      location: { setId: 'destination', path: 'new.path' },
    });
    expect(variableMap(doc, 'source').has(id)).toBe(false);
    expect(variableMap(doc, 'destination').get(id)?.get(VAR_PATH)).toBe('new.path');
  });

  it('makes preserve/remap explicit and duplicate-as-new always remaps', async () => {
    const doc = makeLegacyDoc([
      { setId: 'source', path: 'a' },
      { setId: 'destination', path: 'placeholder' },
    ]);
    await migrateVariableIdentityV2(doc);
    variableMap(doc, 'destination').clear();
    const sourceId = requireVariableIdAtPath(doc, 'source', 'a');
    const store = openCanonicalStore(doc);

    expect(store.chooseVariableIdentity(sourceId, 'preserve')).toBe(sourceId);
    expect(store.chooseVariableIdentity(sourceId, 'remap')).not.toBe(sourceId);
    const duplicate = store.duplicateVariableAsNew({
      variableId: sourceId,
      destination: { setId: 'destination', path: 'copy' },
    });
    expect(duplicate.ok).toBe(true);
    if (!duplicate.ok) throw new Error('expected duplicate success');
    expect(duplicate.variableId).not.toBe(sourceId);
    expect(store.getVariableLocation(sourceId).kind).toBe('Found');
    expect(store.getVariableLocation(duplicate.variableId)).toEqual({
      kind: 'Found',
      variableId: duplicate.variableId,
      location: { setId: 'destination', path: 'copy' },
    });
  });

  it('rejects addSet copying an already-live variable ID into a second entity', async () => {
    const doc = makeLegacyDoc([{ setId: 'source', path: 'a' }]);
    await migrateVariableIdentityV2(doc);
    const sourceId = requireVariableIdAtPath(doc, 'source', 'a');
    const store = openCanonicalStore(doc);

    expect(() => store.addSet({
      id: 'copy-set',
      name: 'Copy',
      variables: {
        [sourceId]: {
          id: sourceId,
          setId: 'copy-set',
          path: 'copy',
          name: 'copy',
          type: 'string',
          value: { type: 'string', source: 'copy' },
        },
      },
    })).toThrow('IdentityAlreadyLive');
    expect(store.getSet('copy-set')).toBeUndefined();
    expect(store.getVariableLocation(sourceId).kind).toBe('Found');
  });

  it('property: varied valid legacy sets/paths migrate deterministically independent of map order', async () => {
    await fc.assert(fc.asyncProperty(
      fc.uniqueArray(
        fc.record({ setId: wellFormedField, path: wellFormedField, source: wellFormedField }),
        {
          maxLength: 12,
          selector: ({ setId, path }) => `${setId.length}:${setId}${path.length}:${path}`,
        },
      ),
      async (entries) => {
        const first = makeLegacyDoc(entries);
        const second = makeLegacyDoc([...entries].reverse());

        await migrateVariableIdentityV2(first);
        await migrateVariableIdentityV2(second);

        const projection = (doc: Y.Doc) => [...doc.getMap<Y.Map<unknown>>(SETS)]
          .flatMap(([setId, set]) => {
            const variables = set.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>>;
            return [...variables].map(([id, variable]) => ({
              id,
              setId,
              path: variable.get(VAR_PATH),
              source: (variable.get(VAR_VALUE) as { source: string }).source,
            }));
          })
          .sort((a, b) => a.id.localeCompare(b.id));

        expect(projection(second)).toEqual(projection(first));
        for (const entry of entries) {
          const id = await deriveLegacyVariableId(entry.setId, entry.path);
          expect(projection(first)).toContainEqual({
            id,
            setId: entry.setId,
            path: entry.path,
            source: entry.source,
          });
          expect(() => encodeLegacyVariableIdentityInput(entry.setId, entry.path)).not.toThrow();
        }
      },
    ), { numRuns: 80 });
  });

  it('property: reopening any migrated valid legacy store is an exact no-op', async () => {
    await fc.assert(fc.asyncProperty(
      fc.uniqueArray(
        fc.record({ setId: wellFormedField, path: wellFormedField }),
        {
          maxLength: 10,
          selector: ({ setId, path }) => `${setId.length}:${setId}${path.length}:${path}`,
        },
      ),
      async (entries) => {
        const doc = makeLegacyDoc(entries);
        await migrateVariableIdentityV2(doc);
        const before = encoded(doc);
        const beforeVector = stateVector(doc);

        await migrateVariableIdentityV2(doc);

        expect(bytes(encoded(doc))).toEqual(bytes(before));
        expect(bytes(stateVector(doc))).toEqual(bytes(beforeVector));
      },
    ), { numRuns: 80 });
  });
});
