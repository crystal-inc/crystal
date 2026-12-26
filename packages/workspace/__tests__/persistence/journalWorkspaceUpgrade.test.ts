import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { WorkspaceTesting } from '../../src/testing';
import { JournalPersistence } from '../../src/persistence/JournalPersistence';
import {
  WorkspaceWriteError,
  type WorkspaceJournal,
  type WorkspaceWriteReceipt,
} from '../../src/persistence/types';

const state = vi.hoisted(() => ({ calls: [] as number[], fail: false }));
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
          id: `test-to-${fromVersion + 1}`,
          fromVersion,
          toVersion: fromVersion + 1,
          migrate(bytes: Uint8Array) {
            state.calls.push(fromVersion);
            if (state.fail) throw Error('conversion failed');
            const doc = new Y.Doc();
            try {
              Y.applyUpdate(doc, bytes);
              doc.getMap('meta').set('storeVersion', fromVersion + 1);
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
afterEach(() => {
  state.calls = [];
  state.fail = false;
});

async function fixture(version = 3) {
  const workspaceId = crypto.randomUUID();
  const source = await WorkspaceTesting.open({ workspaceId });
  source.renamePage(source.getPages()[0]!.id, 'Retained page');
  source.ydoc.getMap('meta').set('storeVersion', version);
  const snapshot = Y.encodeStateAsUpdate(source.ydoc);
  source.ydoc.getMap('meta').set('trailing', { preserved: true });
  const trailing = Y.encodeStateAsUpdate(
    source.ydoc,
    Y.encodeStateVectorFromUpdate(snapshot),
  );
  await source.destroy();
  const updates = [snapshot, trailing];
  const receipts = new Map<string, WorkspaceWriteReceipt>();
  let mode: 'ok' | 'conflict' | 'unknown' | 'bad-receipt' | 'unknown-missing' =
    'ok';
  const journal: WorkspaceJournal = {
    load: async () => ({
      checkpoint: updates[0]!,
      updates: updates.slice(1),
      sequence: String(updates.length),
    }),
    append: vi.fn(async () => {
      throw Error('Unexpected normal append during opening');
    }),
    publishMigration: vi.fn(async (input) => {
      if (
        mode === 'conflict' ||
        input.expectedSequence !== String(updates.length)
      )
        throw new WorkspaceWriteError('not-committed', 'MIGRATION_CONFLICT');
      if (mode === 'unknown-missing')
        throw new WorkspaceWriteError('unknown', 'unresolved reply');
      updates.push(input.update.slice());
      const receipt = {
        libraryId: 'library',
        workspaceId,
        operationId: input.operationId,
        sequence: String(updates.length),
      };
      receipts.set(input.operationId, receipt);
      if (mode === 'unknown')
        throw new WorkspaceWriteError('unknown', 'lost reply');
      return mode === 'bad-receipt'
        ? { ...receipt, workspaceId: 'foreign' }
        : receipt;
    }),
    checkpoint: async () => {},
    resolveReceipt: async (id) => receipts.get(id) ?? null,
    flush: async () => {},
  };
  const open = () =>
    WorkspaceDoc.open({
      workspaceId,
      storage: {
        poolKey: crypto.randomUUID(),
        create: (_name, doc) =>
          new JournalPersistence(journal, workspaceId, doc),
      },
    });
  return {
    open,
    journal,
    updates,
    setMode(value: typeof mode) {
      mode = value;
    },
  };
}

it('opens the complete native head, publishes once before runtime, and skips the chain after reopening', async () => {
  const rig = await fixture();
  const doc = await rig.open();
  try {
    expect(state.calls).toEqual([3, 4]);
    expect(doc.ydoc.getMap('meta').get('storeVersion')).toBe(6);
    expect(doc.getPages()[0]!.name).toBe('Retained page');
    expect(doc.ydoc.getMap('meta').get('trailing')).toEqual({
      preserved: true,
    });
    expect(rig.journal.publishMigration).toHaveBeenCalledOnce();
    expect(rig.journal.append).not.toHaveBeenCalled();
  } finally {
    await doc.destroy();
  }
  const reopened = await rig.open();
  try {
    expect(state.calls).toEqual([3, 4]);
  } finally {
    await reopened.destroy();
  }
});
it.each(['conflict', 'bad-receipt'] as const)(
  'does not expose the runtime after %s',
  async (mode) => {
    const rig = await fixture();
    rig.setMode(mode);
    await expect(rig.open()).rejects.toThrow();
    expect(rig.journal.append).not.toHaveBeenCalled();
    if (mode === 'conflict') expect(rig.updates).toHaveLength(2);
  },
);
it('never offers a checkpoint of the opening that migrated the document', async () => {
  const rig = await fixture();
  const encoded: (Uint8Array | null)[] = [];
  rig.journal.offerCheckpoint = (offer) => void encoded.push(offer.encode());
  await (await rig.open()).destroy();
  expect(encoded).toEqual([null]);
  await (await rig.open()).destroy();
  expect(encoded[1]).toBeInstanceOf(Uint8Array);
  expect(encoded).toHaveLength(2);
});
it('resolves an acknowledged migration after the transport loses its reply', async () => {
  const rig = await fixture();
  rig.setMode('unknown');
  const doc = await rig.open();
  try {
    expect(doc.ydoc.getMap('meta').get('storeVersion')).toBe(6);
    expect(rig.updates).toHaveLength(3);
  } finally {
    await doc.destroy();
  }
});
it('retains the source if conversion fails', async () => {
  const rig = await fixture();
  state.fail = true;
  await expect(rig.open()).rejects.toThrow();
  expect(rig.journal.publishMigration).not.toHaveBeenCalled();
  expect(rig.updates).toHaveLength(2);
});

it('does not expose unresolved migration work after a lost reply', async () => {
  const rig = await fixture();
  rig.setMode('unknown-missing');
  await expect(rig.open()).rejects.toThrow();
  expect(rig.updates).toHaveLength(2);
  expect(rig.journal.append).not.toHaveBeenCalled();
});
it('refuses a migration source addressed to another workspace', async () => {
  const rig = await fixture();
  const foreign = new Y.Doc();
  for (const update of rig.updates) Y.applyUpdate(foreign, update);
  const vector = Y.encodeStateVector(foreign);
  foreign.getMap('meta').set('workspaceId', 'foreign');
  rig.updates.push(Y.encodeStateAsUpdate(foreign, vector));
  foreign.destroy();
  await expect(rig.open()).rejects.toThrow();
  expect(rig.journal.publishMigration).not.toHaveBeenCalled();
});

it('upgrades a schema-5 native journal with only the programs step and keeps it on reopen', async () => {
  const rig = await fixture(5);
  const doc = await rig.open();
  try {
    expect(state.calls).toEqual([]);
    expect(doc.ydoc.getMap('meta').get('storeVersion')).toBe(6);
    expect(doc.ydoc.getMap('programs').size).toBe(0);
    expect(doc.getPages()[0]!.name).toBe('Retained page');
    expect(doc.ydoc.getMap('meta').get('trailing')).toEqual({
      preserved: true,
    });
    expect(rig.journal.publishMigration).toHaveBeenCalledOnce();
    expect(rig.updates).toHaveLength(3);
  } finally {
    await doc.destroy();
  }
  const reopened = await rig.open();
  try {
    expect(reopened.ydoc.getMap('meta').get('storeVersion')).toBe(6);
    expect(rig.journal.publishMigration).toHaveBeenCalledOnce();
  } finally {
    await reopened.destroy();
  }
});
it.each(['conflict', 'unknown-missing'] as const)(
  'converges when an interrupted schema-5 upgrade (%s) is retried',
  async (mode) => {
    const rig = await fixture(5);
    rig.setMode(mode);
    await expect(rig.open()).rejects.toThrow();
    expect(rig.updates).toHaveLength(2);
    rig.setMode('ok');
    const retried = await rig.open();
    try {
      expect(retried.ydoc.getMap('meta').get('storeVersion')).toBe(6);
      expect(retried.getPages()[0]!.name).toBe('Retained page');
      expect(retried.ydoc.getMap('meta').get('trailing')).toEqual({
        preserved: true,
      });
      expect(rig.updates).toHaveLength(3);
      expect(rig.journal.append).not.toHaveBeenCalled();
    } finally {
      await retried.destroy();
    }
    const replay = new Y.Doc();
    try {
      for (const update of rig.updates) Y.applyUpdate(replay, update);
      expect(replay.getMap('meta').get('storeVersion')).toBe(6);
    } finally {
      replay.destroy();
    }
  },
);
