import { writeHistoricalCompactSource } from './_compactStoredSource';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createTestWebLocks } from '../../src/testing';
import { holdWorkspaceDatabase } from '../../src/persistence/databaseLock';
import {
  CompactDocumentState,
  decodeSnapshot,
  encodeSnapshot,
  replayBatch,
  type ClientBatch,
} from '@repo/document-ops';
import { CompactDocument } from '@repo/engine/compact';
import {
  COMPACT_UPGRADE_BACKUPS_KEY,
  CompactPersistence,
} from '../../src/persistence/CompactPersistence';
import { encodeCompactWorkspaceCapture } from '../../src/compact/compactWorkspaceSnapshot';
import type { PreparedCompactWorkspaceUpgrade } from '../../src/migrations/prepareCompactWorkspaceUpgrade';
beforeEach(() => {
  vi.stubGlobal('navigator', { locks: createTestWebLocks() });
});
const copies: CompactPersistence[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(copies.splice(0).map((copy) => copy.destroy()));
  vi.unstubAllGlobals();
});
async function open(name: string) {
  const result = await CompactPersistence.open(name);
  copies.push(result.persistence);
  return result;
}
const pending: ClientBatch[] = [
  {
    opId: 'pending-one',
    baseSeq: 2,
    ops: [
      {
        op: 'set',
        kind: 'page',
        id: 'page-one',
        key: 'sys:name',
        value: 'pending',
      },
    ],
  },
];
function initial() {
  const state = new CompactDocumentState();
  replayBatch(
    state,
    {
      opId: 'seed',
      baseSeq: 0,
      ops: [
        {
          op: 'create',
          kind: 'meta',
          id: 'meta',
          props: { storeVersion: 3, workspaceId: 'workspace-one' },
        },
        {
          op: 'create',
          kind: 'page',
          id: 'page-one',
          props: { 'sys:name': 'original' },
        },
      ],
    },
    1,
  );
  return encodeSnapshot(state);
}
async function seed(name: string) {
  const created = await open(name);
  const snapshot = initial();
  await writeHistoricalCompactSource(name, {
    committed: { snapshot, headSeq: 1, revision: 'original-revision' },
  });
  await created.persistence.destroy();
  const { persistence } = await open(name);
  const doc = CompactDocument.fromSnapshot(snapshot);
  persistence.attach(doc);
  doc.applyRemote({
    opId: 'log-one',
    seq: 2,
    actorId: 'remote',
    ops: [
      {
        op: 'set',
        kind: 'page',
        id: 'page-one',
        key: 'sys:name',
        value: 'committed log',
      },
    ],
  });
  persistence.writeCursor({
    generation: 4,
    serverSeq: 2,
    stateHash: 'old-content-hash',
  });
  await persistence.flush();
  await writeHistoricalCompactSource(name, { pending });
  await persistence.destroy();
  doc.destroy();
  return open(name);
}
function prepared(snapshot = initial()): PreparedCompactWorkspaceUpgrade {
  const doc = CompactDocument.fromSnapshot(snapshot);
  doc.replayCommitted([
    {
      seq: 2,
      batch: {
        opId: 'log-one',
        baseSeq: 1,
        ops: [
          {
            op: 'set',
            kind: 'page',
            id: 'page-one',
            key: 'sys:name',
            value: 'committed log',
          },
        ],
      },
    },
  ]);
  const sourceCapture = encodeCompactWorkspaceCapture({
    committed: encodeSnapshot(doc.committed),
    pending,
    resources: new Uint8Array([0, 0]),
  });
  doc.committed.mergeSet(
    doc.committed.record('meta', 'meta'),
    'storeVersion',
    5,
    { seq: 3, op: 0 },
  );
  const result = {
    snapshot: encodeSnapshot(doc.committed),
    pending,
    revision: 'migrated-revision',
    sourceCapture,
    fromVersion: 3,
    toVersion: 5,
    appliedMigrationIds: ['to-4', 'to-5'],
    headSeq: 2,
  };
  doc.destroy();
  return result;
}
async function backups(name: string): Promise<unknown[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('state', 'readonly');
      const req = tx.objectStore('state').get(COMPACT_UPGRADE_BACKUPS_KEY);
      tx.oncomplete = () => resolve(req.result ?? []);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
it('atomically publishes migrated committed state and pending work and retains the exact original durable source', async () => {
  const name = `compact-upgrade-${crypto.randomUUID()}`;
  const { persistence, stored } = await seed(name);
  const migrated = await persistence.publishUpgrade(stored, prepared());
  expect(
    decodeSnapshot(migrated.snapshot!).get('meta', 'meta', 'storeVersion'),
  ).toBe(5);
  expect(migrated.log).toEqual([]);
  expect(migrated.pending).toEqual(pending);
  expect(migrated.cursor).toEqual({ generation: 4, serverSeq: 2 });
  const reopened = await open(name);
  expect(reopened.stored).toEqual(migrated);
  expect(decodeSnapshot(reopened.stored.snapshot!).headSeq).toBe(2);
  expect(
    decodeSnapshot(reopened.stored.snapshot!).get(
      'page',
      'page-one',
      'sys:name',
    ),
  ).toBe('committed log');
  const history = await backups(name);
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({
    fromVersion: 3,
    toVersion: 5,
    sourceCapture: prepared().sourceCapture,
  });
});
it.each(['snapshot', 'revision', 'pending', 'cursor', 'log'] as const)(
  'refuses a concurrent %s change without replacing any stored content',
  async (field) => {
    const name = `compact-upgrade-conflict-${crypto.randomUUID()}`;
    const { persistence, stored } = await seed(name);
    const concurrent = await open(name);
    if (field === 'snapshot') {
      const changed = decodeSnapshot(initial());
      changed.mergeSet(
        changed.record('page', 'page-one'),
        'sys:name',
        'changed snapshot',
        { seq: 1, op: 3 },
      );
      await writeHistoricalCompactSource(name, {
        committed: {
          snapshot: encodeSnapshot(changed),
          headSeq: 1,
          revision: 'original-revision',
        },
      });
    } else if (field === 'revision')
      await writeHistoricalCompactSource(name, {
        committed: {
          snapshot: initial(),
          headSeq: 1,
          revision: 'changed-revision',
        },
      });
    else if (field === 'pending')
      await writeHistoricalCompactSource(name, { pending: [] });
    else if (field === 'cursor')
      concurrent.persistence.writeCursor({ generation: 4, serverSeq: 3 });
    else {
      const doc = CompactDocument.fromSnapshot(initial());
      concurrent.persistence.attach(doc);
      doc.applyRemote({
        opId: 'changed-log',
        seq: 2,
        actorId: 'remote',
        ops: [],
      });
    }
    await concurrent.persistence.flush();
    await concurrent.persistence.destroy();
    const beforeCopy = await open(name);
    const before = beforeCopy.stored;
    await beforeCopy.persistence.destroy();
    await expect(
      persistence.publishUpgrade(stored, prepared()),
    ).rejects.toThrow();
    expect((await open(name)).stored).toEqual(before);
    expect(await backups(name)).toEqual([]);
  },
);
it('retains a supplied source capture when the durable copy was still empty', async () => {
  const name = `compact-upgrade-empty-${crypto.randomUUID()}`;
  const { persistence, stored } = await open(name);
  await persistence.publishUpgrade(stored, prepared());
  expect(
    decodeSnapshot((await open(name)).stored.snapshot!).get(
      'meta',
      'meta',
      'storeVersion',
    ),
  ).toBe(5);
  expect((await backups(name))[0]).toMatchObject({
    sourceCapture: prepared().sourceCapture,
  });
});
it('rolls the recovery backup and migrated bytes back together if publication fails', async () => {
  const name = `compact-upgrade-failure-${crypto.randomUUID()}`;
  const { persistence, stored } = await seed(name);
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    if (key === 'committed')
      throw new DOMException('injected quota failure', 'QuotaExceededError');
    return put.call(this, value, key);
  });
  await expect(
    persistence.publishUpgrade(stored, prepared()),
  ).rejects.toThrow();
  vi.restoreAllMocks();
  const retained = await open(name);
  expect(retained.stored).toEqual(stored);
  await retained.persistence.destroy();
  expect(await backups(name)).toEqual([]);
  await persistence.publishUpgrade(stored, prepared());
  expect(
    decodeSnapshot((await open(name)).stored.snapshot!).get(
      'meta',
      'meta',
      'storeVersion',
    ),
  ).toBe(5);
});

it('bounds recovery history to the two most recent original states', async () => {
  const name = `compact-upgrade-retention-${crypto.randomUUID()}`;
  let current = await seed(name);
  for (const toVersion of [5, 6, 7]) {
    const upgrade = prepared(current.stored.snapshot!);
    const state = decodeSnapshot(upgrade.snapshot);
    state.mergeSet(state.record('meta', 'meta'), 'storeVersion', toVersion, {
      seq: 3,
      op: toVersion,
    });
    await current.persistence.publishUpgrade(current.stored, {
      ...upgrade,
      snapshot: encodeSnapshot(state),
      fromVersion: toVersion === 5 ? 3 : toVersion - 1,
      toVersion,
    });
    await current.persistence.destroy();
    current = await open(name);
  }
  expect(await backups(name)).toMatchObject([
    { fromVersion: 5, toVersion: 6 },
    { fromVersion: 6, toVersion: 7 },
  ]);
});

it('replaces a validated source atomically without retaining its old resume cursor or fabricating migration history', async () => {
  const name = `compact-replacement-${crypto.randomUUID()}`;
  const { persistence, stored } = await seed(name);
  const replacement = prepared();
  const published = await persistence.publishReplacement(stored, replacement);
  expect(published.cursor).toBeNull();
  expect((await open(name)).stored).toEqual(published);
  const history = await backups(name);
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({
    kind: 'replacement',
    source: {
      committed: {
        headSeq: 1,
        revision: 'original-revision',
        snapshot: initial(),
      },
      pending,
      cursor: { generation: 4, serverSeq: 2, stateHash: 'old-content-hash' },
    },
  });
  expect(history[0]).not.toHaveProperty('fromVersion');
  expect(Reflect.get(persistence, 'admissionSource')).toBeNull();
});

it('releases its opening source references when runtime attaches or the owner closes', async () => {
  const name = `compact-admission-lifetime-${crypto.randomUUID()}`;
  const { persistence, stored } = await seed(name);
  expect(Reflect.get(persistence, 'admissionSource')).not.toBeNull();
  const doc = CompactDocument.fromSnapshot(stored.snapshot!);
  persistence.attach(doc);
  expect(Reflect.get(persistence, 'admissionSource')).toBeNull();
  await expect(persistence.publishUpgrade(stored, prepared())).rejects.toThrow(
    'unattached',
  );
  await persistence.destroy();
  doc.destroy();
  const closing = await open(name);
  expect(Reflect.get(closing.persistence, 'admissionSource')).not.toBeNull();
  await closing.persistence.destroy();
  expect(Reflect.get(closing.persistence, 'admissionSource')).toBeNull();
});

it('blocks an upgrade while another compact author remains open', async () => {
  const name = `compact-upgrade-author-${crypto.randomUUID()}`;
  const first = await seed(name);
  const other = await open(name);
  await expect(
    first.persistence.publishUpgrade(first.stored, prepared()),
  ).rejects.toThrow('Close open');
  expect(await backups(name)).toEqual([]);
  await other.persistence.destroy();
  await first.persistence.publishUpgrade(first.stored, prepared());
  expect(
    decodeSnapshot((await open(name)).stored.snapshot!).get(
      'meta',
      'meta',
      'storeVersion',
    ),
  ).toBe(5);
});

it('refuses a real upgrade without Web Locks while current copy access remains available', async () => {
  vi.stubGlobal('navigator', {});
  const name = `compact-upgrade-no-locks-${crypto.randomUUID()}`;
  const source = await seed(name);
  await expect(
    source.persistence.publishUpgrade(source.stored, prepared()),
  ).rejects.toThrow('requires Web Locks');
  expect((await open(name)).stored).toEqual(source.stored);
  expect(await backups(name)).toEqual([]);
});

it('refuses another compact opener while the publication owns exclusive admission', async () => {
  const name = `compact-upgrade-new-author-${crypto.randomUUID()}`;
  const source = await seed(name);
  const put = IDBObjectStore.prototype.put;
  let opening: ReturnType<typeof CompactPersistence.open> | undefined;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    if (key === COMPACT_UPGRADE_BACKUPS_KEY) {
      opening = CompactPersistence.open(name);
      void opening.catch(() => {});
    }
    return put.call(this, value, key);
  });
  await source.persistence.publishUpgrade(source.stored, prepared());
  expect(opening).toBeDefined();
  await expect(opening).rejects.toThrow('being imported');
});

it('requires Web Locks for an incoming replacement that also needs a real schema migration', async () => {
  vi.stubGlobal('navigator', {});
  const name = `compact-replacement-upgrade-no-locks-${crypto.randomUUID()}`;
  const source = await seed(name);
  const migration = prepared();
  await expect(
    source.persistence.publishReplacement(source.stored, migration, migration),
  ).rejects.toThrow('requires Web Locks');
  expect((await open(name)).stored).toEqual(source.stored);
  expect(await backups(name)).toEqual([]);
});

it('keeps current-schema replacement available without Web Locks', async () => {
  vi.stubGlobal('navigator', {});
  const name = `compact-current-replacement-no-locks-${crypto.randomUUID()}`;
  const source = await seed(name);
  const published = await source.persistence.publishReplacement(
    source.stored,
    prepared(),
  );
  expect(published.cursor).toBeNull();
  expect(
    decodeSnapshot((await open(name)).stored.snapshot!).get(
      'meta',
      'meta',
      'storeVersion',
    ),
  ).toBe(5);
});

it('records conversion provenance for a migrated replacement while resetting the old cursor', async () => {
  const name = `compact-replacement-upgrade-${crypto.randomUUID()}`;
  const source = await seed(name);
  const migration = prepared();
  const published = await source.persistence.publishReplacement(
    source.stored,
    migration,
    migration,
  );
  expect(published.cursor).toBeNull();
  expect((await backups(name))[0]).toMatchObject({
    kind: 'replacement',
    fromVersion: 3,
    toVersion: 5,
    appliedMigrationIds: ['to-4', 'to-5'],
    sourceCapture: migration.sourceCapture,
  });
});

it('blocks upgrades while a released client holds only the original workspace database lease', async () => {
  const name = `compact-upgrade-released-author-${crypto.randomUUID()}`;
  const source = await seed(name);
  const releaseLegacy = holdWorkspaceDatabase(name);
  await Promise.resolve();
  try {
    await expect(
      source.persistence.publishUpgrade(source.stored, prepared()),
    ).rejects.toThrow('Close open');
    const retained = await open(name);
    expect(retained.stored).toEqual(source.stored);
    await retained.persistence.destroy();
    expect(await backups(name)).toEqual([]);
  } finally {
    releaseLegacy();
  }
  await source.persistence.publishUpgrade(source.stored, prepared());
  expect(
    decodeSnapshot((await open(name)).stored.snapshot!).get(
      'meta',
      'meta',
      'storeVersion',
    ),
  ).toBe(5);
});
