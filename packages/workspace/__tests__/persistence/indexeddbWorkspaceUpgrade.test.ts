import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { WorkspaceTesting, createTestWebLocks } from '../../src/testing';
import {
  Persistence,
  reserveNewWorkspaceDatabase,
} from '../../src/persistence/Persistence';
import { workspaceDbName } from '../../src/persistence/types';
import { registerBrowserPersistenceOwner } from '../../src/persistence/browserPersistenceMigration';
import { WORKSPACE_UPGRADE_BACKUPS_KEY } from '../../src/persistence/migrations/indexeddb/upgradeIndexeddbWorkspace';

const migration = vi.hoisted(() => ({
  calls: [] as number[],
  fail: false,
  onStep: undefined as (() => void) | undefined,
}));
vi.mock('../../src/migrations/registry', async (original) => {
  const actual =
    await original<typeof import('../../src/migrations/registry')>();
  return {
    ...actual,
    WORKSPACE_YJS_MIGRATIONS: {
      ...actual.WORKSPACE_YJS_MIGRATIONS,
      minimumVersion: 3,
      steps: [
        ...[3, 4].map((fromVersion) => ({
          id: `workspace-to-${fromVersion + 1}`,
          fromVersion,
          toVersion: fromVersion + 1,
          migrate(bytes: Uint8Array) {
            migration.calls.push(fromVersion);
            migration.onStep?.();
            if (migration.fail) throw new Error('conversion failed');
            const doc = new Y.Doc();
            try {
              Y.applyUpdate(doc, bytes);
              doc.getMap('meta').set('storeVersion', fromVersion + 1);
              doc.getMap('meta').set(`step-${fromVersion + 1}`, true);
              return Y.encodeStateAsUpdate(doc);
            } finally {
              doc.destroy();
            }
          },
        })),
        ...actual.WORKSPACE_YJS_MIGRATIONS.steps,
      ],
    },
  };
});

beforeEach(() => {
  migration.calls = [];
  migration.fail = false;
  migration.onStep = undefined;
  vi.stubGlobal('navigator', { locks: createTestWebLocks() });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openDatabase(name: string): Promise<IDBDatabase> {
  const request = indexedDB.open(name);
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readStored(name: string) {
  const db = await openDatabase(name);
  try {
    return await new Promise<{
      updates: Uint8Array[];
      custom: unknown[];
      customKeys: IDBValidKey[];
    }>((resolve, reject) => {
      const transaction = db.transaction(['updates', 'custom'], 'readonly');
      const updates = transaction.objectStore('updates').getAll();
      const custom = transaction.objectStore('custom').getAll();
      const customKeys = transaction.objectStore('custom').getAllKeys();
      transaction.oncomplete = () =>
        resolve({
          updates: updates.result,
          custom: custom.result,
          customKeys: customKeys.result,
        });
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

async function expectSourceRetained(
  name: string,
  source: Uint8Array,
  extraUpdates: readonly Uint8Array[] = [],
  version = 3,
) {
  const stored = await readStored(name);
  expect(stored.updates[0]).toEqual(source);
  // The initial read provider retains y-indexeddb's existing empty-update append.
  expect(
    stored.updates.filter(
      (update) => !(update.length === 2 && update[0] === 0 && update[1] === 0),
    ),
  ).toEqual([source, ...extraUpdates]);
  expect(stored.updates).toContainEqual(new Uint8Array([0, 0]));
  expect(stored.customKeys).toEqual(['outbox']);
  expect(stored.custom).toEqual([{ pending: ['local-edit'] }]);
  const doc = new Y.Doc();
  try {
    stored.updates.forEach((update) => Y.applyUpdate(doc, update));
    expect(doc.getMap('meta').get('storeVersion')).toBe(version);
    expect(doc.getMap('meta').get('foreign')).toEqual({
      value: 'untouched',
    });
    expect(doc.getMap('images').get('image-a')).toEqual(
      new Uint8Array([9, 8, 7]),
    );
  } finally {
    doc.destroy();
  }
}

async function seedOldWorkspace(version = 3) {
  const workspaceId = `upgrade-${crypto.randomUUID()}`;
  const source = await WorkspaceTesting.open({ workspaceId });
  source.renamePage(source.getPages()[0]!.id, 'Retained page');
  source.ydoc.getMap('meta').set('storeVersion', version);
  source.ydoc.getMap('meta').set('foreign', { value: 'untouched' });
  source.ydoc.getMap('images').set('image-a', new Uint8Array([9, 8, 7]));
  const update = Y.encodeStateAsUpdate(source.ydoc);
  await source.destroy();
  const dbName = workspaceDbName(workspaceId);
  await reserveNewWorkspaceDatabase(dbName);
  const db = await openDatabase(dbName);
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['updates', 'custom'], 'readwrite');
    transaction.objectStore('updates').add(update);
    transaction
      .objectStore('custom')
      .put({ pending: ['local-edit'] }, 'outbox');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  db.close();
  return { workspaceId, dbName, update };
}

describe('opening a stored IndexedDB workspace', () => {
  it('publishes every required upgrade before exposing the workspace and reopens without rerunning it', async () => {
    const { workspaceId, dbName } = await seedOldWorkspace();
    const doc = await WorkspaceDoc.open({ workspaceId });
    try {
      expect(doc.ydoc.getMap('meta').get('storeVersion')).toBe(7);
      expect(doc.getPages().map((page) => page.name)).toEqual([
        'Retained page',
      ]);
      expect(doc.ydoc.getMap('meta').toJSON()).toMatchObject({
        foreign: { value: 'untouched' },
        'step-4': true,
        'step-5': true,
      });
      expect(doc.ydoc.getMap('images').get('image-a')).toEqual(
        new Uint8Array([9, 8, 7]),
      );
      expect(migration.calls).toEqual([3, 4]);
      doc.renamePage(doc.getPages()[0]!.id, 'Edited after upgrade');
    } finally {
      await doc.destroy();
    }
    const reopened = await WorkspaceDoc.open({ workspaceId });
    try {
      expect(reopened.getPages()[0]!.name).toBe('Edited after upgrade');
      expect(reopened.ydoc.getMap('meta').get('storeVersion')).toBe(7);
      expect(migration.calls).toEqual([3, 4]);
      const raw = new Y.Doc();
      const persistence = new Persistence(dbName, raw);
      try {
        await persistence.whenSynced();
        expect(await persistence.customValues().get('outbox')).toEqual({
          pending: ['local-edit'],
        });
        const backups = await persistence.customValues().get<
          {
            fromVersion: number;
            toVersion: number;
            sourceUpdates: { key: IDBValidKey; bytes: Uint8Array }[];
          }[]
        >(WORKSPACE_UPGRADE_BACKUPS_KEY);
        expect(backups).toHaveLength(1);
        expect(backups![0]).toMatchObject({ fromVersion: 3, toVersion: 7 });
        const recovery = new Y.Doc();
        try {
          backups![0]!.sourceUpdates.forEach((record) =>
            Y.applyUpdate(recovery, record.bytes),
          );
          expect(recovery.getMap('meta').get('storeVersion')).toBe(3);
          expect(recovery.getMap('meta').get('foreign')).toEqual({
            value: 'untouched',
          });
          expect(recovery.getMap('images').get('image-a')).toEqual(
            new Uint8Array([9, 8, 7]),
          );
        } finally {
          recovery.destroy();
        }
      } finally {
        await persistence.destroy();
        raw.destroy();
      }
    } finally {
      await reopened.destroy();
    }
  });

  it('retains the source and pending outbox after a conversion fails, then can retry', async () => {
    const { workspaceId, dbName, update } = await seedOldWorkspace();
    migration.fail = true;
    await expect(WorkspaceDoc.open({ workspaceId })).rejects.toMatchObject({
      stage: 'synchronization',
    });
    await expectSourceRetained(dbName, update);
    migration.fail = false;
    const retried = await WorkspaceDoc.open({ workspaceId });
    try {
      expect(retried.getPages()[0]!.name).toBe('Retained page');
      expect(retried.ydoc.getMap('meta').get('storeVersion')).toBe(7);
    } finally {
      await retried.destroy();
    }
  });

  it('rolls the migration delta back when its recovery backup cannot be stored', async () => {
    const { workspaceId, dbName, update } = await seedOldWorkspace();
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value,
      key,
    ) {
      if (key === WORKSPACE_UPGRADE_BACKUPS_KEY)
        throw new DOMException(
          'No space for recovery backup',
          'QuotaExceededError',
        );
      return put.call(this, value, key);
    });
    await expect(WorkspaceDoc.open({ workspaceId })).rejects.toMatchObject({
      cause: { name: 'QuotaExceededError' },
    });
    await expectSourceRetained(dbName, update);
  });

  it('protects a stored legacy source from both a local view and a second tab', async () => {
    const { workspaceId, dbName, update } = await seedOldWorkspace();
    const owner = registerBrowserPersistenceOwner(dbName);
    await owner.ready;
    try {
      await expect(WorkspaceDoc.open({ workspaceId })).rejects.toMatchObject({
        cause: { message: expect.stringContaining('Close open') },
      });
      expect(migration.calls).toEqual([]);
      await expectSourceRetained(dbName, update);
    } finally {
      await owner.release();
    }

    let release!: () => void;
    let admitted!: () => void;
    const ready = new Promise<void>((resolve) => {
      admitted = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const otherTab = navigator.locks.request(
      `crystal-browser-persistence:${dbName}`,
      { mode: 'shared' },
      async () => {
        admitted();
        await held;
      },
    );
    await ready;
    const request = vi.spyOn(navigator.locks, 'request');
    try {
      await expect(WorkspaceDoc.open({ workspaceId })).rejects.toMatchObject({
        cause: { message: expect.stringContaining('Close open') },
      });
      expect(request).toHaveBeenCalledWith(
        `crystal-browser-persistence:${dbName}`,
        { mode: 'exclusive', ifAvailable: true },
        expect.any(Function),
      );
      expect(migration.calls).toEqual([]);
      await expectSourceRetained(dbName, update);
    } finally {
      request.mockRestore();
      release();
      await otherTab;
    }
  });

  it('requires Web Locks for conversion while current and fresh workspaces remain usable without them', async () => {
    const { workspaceId, dbName, update } = await seedOldWorkspace();
    vi.stubGlobal('navigator', {});
    await expect(WorkspaceDoc.open({ workspaceId })).rejects.toMatchObject({
      cause: { message: expect.stringContaining('Web Locks') },
    });
    expect(migration.calls).toEqual([]);
    await expectSourceRetained(dbName, update);
    const freshId = `fresh-${crypto.randomUUID()}`;
    const fresh = await WorkspaceDoc.open({ workspaceId: freshId });
    await fresh.destroy();
    const current = await WorkspaceDoc.open({ workspaceId: freshId });
    try {
      expect(current.getPages()).toHaveLength(1);
      expect(migration.calls).toEqual([]);
    } finally {
      await current.destroy();
    }
  });

  it.each(['append', 'replace'] as const)(
    'refuses publication if an uncoordinated writer changes source %s during conversion',
    async (mode) => {
      const { workspaceId, dbName, update } = await seedOldWorkspace();
      const writer = await openDatabase(dbName);
      const concurrentDoc = new Y.Doc();
      Y.applyUpdate(concurrentDoc, update);
      concurrentDoc.getMap('meta').set('concurrent', 'retained');
      const concurrentUpdate = Y.encodeStateAsUpdate(concurrentDoc);
      concurrentDoc.destroy();
      migration.onStep = () => {
        migration.onStep = undefined;
        const store = writer
          .transaction('updates', 'readwrite')
          .objectStore('updates');
        if (mode === 'append') store.add(concurrentUpdate);
        else store.put(concurrentUpdate, 1);
      };
      try {
        await expect(WorkspaceDoc.open({ workspaceId })).rejects.toMatchObject({
          cause: {
            message: expect.stringContaining('changed while preparing'),
          },
        });
        await expectSourceRetained(
          dbName,
          mode === 'append' ? update : concurrentUpdate,
          mode === 'append' ? [concurrentUpdate] : [],
        );
        const stored = await readStored(dbName);
        expect(stored.updates).toContainEqual(concurrentUpdate);
      } finally {
        writer.close();
      }
    },
  );

  it('bounds recovery retention while preserving the pending outbox', async () => {
    const { workspaceId, dbName } = await seedOldWorkspace();
    for (let run = 0; run < 3; run++) {
      const doc = await WorkspaceDoc.open({ workspaceId });
      try {
        expect(doc.ydoc.getMap('meta').get('storeVersion')).toBe(7);
        if (run < 2) doc.ydoc.getMap('meta').set('storeVersion', 3);
      } finally {
        await doc.destroy();
      }
    }
    const stored = await readStored(dbName);
    expect(
      stored.custom[stored.customKeys.indexOf(WORKSPACE_UPGRADE_BACKUPS_KEY)],
    ).toHaveLength(2);
    expect(stored.custom[stored.customKeys.indexOf('outbox')]).toEqual({
      pending: ['local-edit'],
    });
  });

  it('upgrades a schema-5 workspace with the programs and prototype steps and keeps one recovery copy', async () => {
    const { workspaceId, dbName } = await seedOldWorkspace(5);
    const doc = await WorkspaceDoc.open({ workspaceId });
    try {
      expect(migration.calls).toEqual([]);
      expect(doc.ydoc.getMap('meta').get('storeVersion')).toBe(7);
      expect(doc.ydoc.getMap('programs').size).toBe(0);
      expect(doc.getPages()[0]!.name).toBe('Retained page');
      expect(doc.ydoc.getMap('meta').get('foreign')).toEqual({
        value: 'untouched',
      });
      expect(doc.ydoc.getMap('images').get('image-a')).toEqual(
        new Uint8Array([9, 8, 7]),
      );
    } finally {
      await doc.destroy();
    }
    const reopened = await WorkspaceDoc.open({ workspaceId });
    await reopened.destroy();
    const stored = await readStored(dbName);
    expect(stored.custom[stored.customKeys.indexOf('outbox')]).toEqual({
      pending: ['local-edit'],
    });
    const backups = stored.custom[
      stored.customKeys.indexOf(WORKSPACE_UPGRADE_BACKUPS_KEY)
    ] as { fromVersion: number; toVersion: number }[];
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatchObject({ fromVersion: 5, toVersion: 7 });
  });

  it('interrupted Yjs upgrade retried converges', async () => {
    const { workspaceId, dbName, update } = await seedOldWorkspace(5);
    const put = IDBObjectStore.prototype.put;
    const interrupt = vi
      .spyOn(IDBObjectStore.prototype, 'put')
      .mockImplementation(function (this: IDBObjectStore, value, key) {
        if (key === WORKSPACE_UPGRADE_BACKUPS_KEY)
          throw new DOMException('Interrupted', 'QuotaExceededError');
        return put.call(this, value, key);
      });
    await expect(WorkspaceDoc.open({ workspaceId })).rejects.toMatchObject({
      cause: { name: 'QuotaExceededError' },
    });
    await expectSourceRetained(dbName, update, [], 5);
    interrupt.mockRestore();
    const retried = await WorkspaceDoc.open({ workspaceId });
    try {
      expect(retried.ydoc.getMap('meta').get('storeVersion')).toBe(7);
      expect(retried.getPages()[0]!.name).toBe('Retained page');
      expect(retried.ydoc.getMap('programs').size).toBe(0);
    } finally {
      await retried.destroy();
    }
    const stored = await readStored(dbName);
    expect(
      stored.custom[stored.customKeys.indexOf(WORKSPACE_UPGRADE_BACKUPS_KEY)],
    ).toHaveLength(1);
    const replay = new Y.Doc();
    try {
      stored.updates.forEach((bytes) => Y.applyUpdate(replay, bytes));
      expect(replay.getMap('meta').get('storeVersion')).toBe(7);
      expect(replay.getMap('meta').get('foreign')).toEqual({
        value: 'untouched',
      });
    } finally {
      replay.destroy();
    }
  });
});
