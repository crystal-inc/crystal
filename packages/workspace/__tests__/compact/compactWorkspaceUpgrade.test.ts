import { writeHistoricalCompactSource } from '../persistence/_compactStoredSource';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { WorkspaceTesting, createTestWebLocks } from '../../src/testing';
import {
  CompactPersistence,
  compactWorkspaceDbName,
} from '../../src/persistence/CompactPersistence';
import { workspaceDbName } from '../../src/persistence/types';
const state = vi.hoisted(() => ({ calls: [] as number[], fail: false }));
vi.mock('../../src/migrations/registry', async (original) => {
  const registry =
    await original<typeof import('../../src/migrations/registry')>();
  const { decodeCompactWorkspaceCapture, encodeCompactWorkspaceCapture } =
    await import('../../src/compact/compactWorkspaceSnapshot');
  const { decodeSnapshot, encodeSnapshot } = await import('@repo/document-ops');
  return {
    ...registry,
    WORKSPACE_COMPACT_MIGRATIONS: {
      ...registry.WORKSPACE_COMPACT_MIGRATIONS,
      minimumVersion: 3,
      steps: [
        ...[3, 4].map((fromVersion) => ({
          id: `to-${fromVersion + 1}`,
          fromVersion,
          toVersion: fromVersion + 1,
          migrate(bytes: Uint8Array) {
            state.calls.push(fromVersion);
            if (state.fail) throw Error('injected migration failure');
            const capture = decodeCompactWorkspaceCapture(bytes);
            const doc = decodeSnapshot(capture.committed);
            doc.mergeSet(
              doc.record('meta', 'meta'),
              'storeVersion',
              fromVersion + 1,
              { seq: doc.headSeq + 1, op: 0 },
            );
            return encodeCompactWorkspaceCapture({
              ...capture,
              committed: encodeSnapshot(doc),
            });
          },
        })),
        ...registry.WORKSPACE_COMPACT_MIGRATIONS.steps,
      ],
    },
  };
});
beforeEach(() => vi.stubGlobal('navigator', { locks: createTestWebLocks() }));
afterEach(() => {
  vi.unstubAllGlobals();
  state.calls = [];
  state.fail = false;
  vi.restoreAllMocks();
});
async function seed(version = 3) {
  const workspaceId = `compact-upgrade-${crypto.randomUUID()}`;
  const source = await WorkspaceTesting.openCompact({ workspaceId });
  const doc = decodeSnapshot(encodeSnapshot(source.compactDocument!.committed));
  const pageId = source.getPages()[0]!.id;
  doc.mergeSet(doc.record('meta', 'meta'), 'storeVersion', version, {
    seq: doc.headSeq + 1,
    op: 0,
  });
  const snapshot = encodeSnapshot(doc);
  await source.destroy();
  const pending = [
    {
      opId: 'retained-pending',
      baseSeq: doc.headSeq,
      ops: [
        {
          op: 'set' as const,
          kind: 'page' as const,
          id: pageId,
          key: 'sys:name',
          value: 'Pending name',
        },
      ],
    },
  ];
  const database = compactWorkspaceDbName(workspaceDbName(workspaceId));
  const { persistence } = await CompactPersistence.open(database);
  await writeHistoricalCompactSource(database, {
    committed: { snapshot, headSeq: doc.headSeq, revision: 'old-revision' },
    pending,
  });
  await persistence.destroy();
  return { workspaceId, database, pending, snapshot, pageId };
}
it('durably upgrades on normal open before linking transport and preserves pending work across cold reopen', async () => {
  const rig = await seed();
  let published = false;
  let sends = 0;
  const original = CompactPersistence.prototype.publishUpgrade;
  const publish = vi
    .spyOn(CompactPersistence.prototype, 'publishUpgrade')
    .mockImplementation(async function (this: CompactPersistence, ...args) {
      const result = await original.apply(this, args);
      published = true;
      return result;
    });
  const transport = {
    link() {
      expect(published).toBe(true);
      return {
        attach() {},
        close() {},
        send() {
          expect(published).toBe(true);
          sends++;
        },
      };
    },
  };
  const doc = await WorkspaceDoc.open({
    workspaceId: rig.workspaceId,
    backend: 'compact',
    compact: { transport },
  });
  try {
    expect(state.calls).toEqual([3, 4]);
    expect(publish).toHaveBeenCalledOnce();
    expect(sends).toBe(1);
    expect(doc.getPages()[0]!.name).toBe('Pending name');
    expect(doc.compactDocument!.pendingBatches).toEqual(rig.pending);
  } finally {
    await doc.destroy();
  }
  const stored = await CompactPersistence.open(rig.database);
  try {
    expect(
      decodeSnapshot(stored.stored.snapshot!).get(
        'meta',
        'meta',
        'storeVersion',
      ),
    ).toBe(7);
    expect(stored.stored.pending).toEqual(rig.pending);
  } finally {
    await stored.persistence.destroy();
  }
  const reopened = await WorkspaceDoc.open({
    workspaceId: rig.workspaceId,
    backend: 'compact',
    compact: { transport },
  });
  try {
    expect(state.calls).toEqual([3, 4]);
    expect(publish).toHaveBeenCalledOnce();
  } finally {
    await reopened.destroy();
  }
});
it('does not connect or overwrite the old source when conversion fails', async () => {
  const rig = await seed();
  state.fail = true;
  const link = vi.fn();
  await expect(
    WorkspaceDoc.open({
      workspaceId: rig.workspaceId,
      backend: 'compact',
      compact: { transport: { link } },
    }),
  ).rejects.toThrow();
  expect(link).not.toHaveBeenCalled();
  const stored = await CompactPersistence.open(rig.database);
  try {
    expect(stored.stored.snapshot).toEqual(rig.snapshot);
    expect(stored.stored.pending).toEqual(rig.pending);
  } finally {
    await stored.persistence.destroy();
  }
});
it('retains the previous durable copy when a replacement source cannot migrate', async () => {
  const rig = await seed();
  state.fail = true;
  const link = vi.fn();
  await expect(
    WorkspaceDoc.open({
      workspaceId: rig.workspaceId,
      backend: 'compact',
      compact: {
        snapshot: rig.snapshot,
        replaceStored: true,
        transport: { link },
      },
    }),
  ).rejects.toThrow();
  expect(link).not.toHaveBeenCalled();
  const retained = await CompactPersistence.open(rig.database);
  try {
    expect(retained.stored.snapshot).toEqual(rig.snapshot);
    expect(retained.stored.pending).toEqual(rig.pending);
  } finally {
    await retained.persistence.destroy();
  }
});
it('requires proven exclusive ownership when an older server snapshot replaces the local copy', async () => {
  const rig = await seed();
  vi.stubGlobal('navigator', {});
  const link = vi.fn();
  await expect(
    WorkspaceDoc.open({
      workspaceId: rig.workspaceId,
      backend: 'compact',
      compact: {
        snapshot: rig.snapshot,
        replaceStored: true,
        transport: { link },
      },
    }),
  ).rejects.toThrow('requires Web Locks');
  expect(link).not.toHaveBeenCalled();
  const retained = await CompactPersistence.open(rig.database);
  try {
    expect(retained.stored.snapshot).toEqual(rig.snapshot);
    expect(retained.stored.pending).toEqual(rig.pending);
  } finally {
    await retained.persistence.destroy();
  }
});

function linkCounter() {
  let sends = 0;
  return {
    get sends() {
      return sends;
    },
    transport: {
      link() {
        return {
          attach() {},
          close() {},
          send() {
            sends++;
          },
        };
      },
    },
  };
}
async function storedVersion(database: string) {
  const stored = await CompactPersistence.open(database);
  try {
    return {
      version: decodeSnapshot(stored.stored.snapshot!).get(
        'meta',
        'meta',
        'storeVersion',
      ),
      pending: stored.stored.pending,
    };
  } finally {
    await stored.persistence.destroy();
  }
}
it('upgrades a stored schema-5 compact workspace with the programs and prototype steps', async () => {
  const rig = await seed(5);
  const link = linkCounter();
  const publish = vi.spyOn(CompactPersistence.prototype, 'publishUpgrade');
  const doc = await WorkspaceDoc.open({
    workspaceId: rig.workspaceId,
    backend: 'compact',
    compact: { transport: link.transport },
  });
  try {
    expect(state.calls).toEqual([]);
    expect(publish).toHaveBeenCalledOnce();
    expect(doc.getPages()[0]!.name).toBe('Pending name');
    expect(doc.compactDocument!.pendingBatches).toEqual(rig.pending);
    expect(link.sends).toBe(1);
  } finally {
    await doc.destroy();
  }
  expect(await storedVersion(rig.database)).toEqual({
    version: 7,
    pending: rig.pending,
  });
  const reopened = await WorkspaceDoc.open({
    workspaceId: rig.workspaceId,
    backend: 'compact',
    compact: { transport: link.transport },
  });
  try {
    expect(publish).toHaveBeenCalledOnce();
  } finally {
    await reopened.destroy();
  }
});
it('converges when an interrupted schema-5 compact upgrade is retried', async () => {
  const rig = await seed(5);
  const publish = vi
    .spyOn(CompactPersistence.prototype, 'publishUpgrade')
    .mockRejectedValueOnce(new Error('interrupted publication'));
  const link = vi.fn();
  await expect(
    WorkspaceDoc.open({
      workspaceId: rig.workspaceId,
      backend: 'compact',
      compact: { transport: { link } },
    }),
  ).rejects.toThrow();
  expect(link).not.toHaveBeenCalled();
  const retained = await CompactPersistence.open(rig.database);
  try {
    expect(retained.stored.snapshot).toEqual(rig.snapshot);
    expect(retained.stored.pending).toEqual(rig.pending);
  } finally {
    await retained.persistence.destroy();
  }
  const retried = await WorkspaceDoc.open({
    workspaceId: rig.workspaceId,
    backend: 'compact',
    compact: { transport: linkCounter().transport },
  });
  try {
    expect(publish).toHaveBeenCalledTimes(2);
    expect(retried.getPages()[0]!.name).toBe('Pending name');
    expect(retried.compactDocument!.pendingBatches).toEqual(rig.pending);
  } finally {
    await retried.destroy();
  }
  expect(await storedVersion(rig.database)).toEqual({
    version: 7,
    pending: rig.pending,
  });
});
