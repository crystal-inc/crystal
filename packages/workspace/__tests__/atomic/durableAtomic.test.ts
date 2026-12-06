import { AtomicContext } from '../../src/atomic/AtomicContext';
import * as Y from 'yjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SYS_NAME } from '@repo/engine/scene';
import { PAGES } from '../../src/design-document/workspaceRoots';
import { createDurabilityRig } from '../persistence/_durabilityRig';
const rigs: ReturnType<typeof createDurabilityRig>[] = [];
const rig = () => {
  const value = createDurabilityRig();
  rigs.push(value);
  return value;
};
afterEach(async () => {
  await Promise.all(rigs.splice(0).map((value) => value.destroy()));
});
describe('durable atomic decision', () => {
  it('unknown_commit_never_rolls_back', async () => {
    const storage = rig();
    const doc = await storage.open();
    storage.failNextWrite('unknown');
    const pending = doc.atomic('Uncertain', () =>
      doc.renamePage(doc.getPages()[0]!.id, 'Pending decision'),
    );
    await vi.waitFor(() =>
      expect(storage.provider.getSnapshot().phase).toBe('blocked'),
    );
    expect(doc.getPages()[0]!.name).toBe('Pending decision');
    const writes = storage.updates.length;
    await doc.flushPersistence();
    await pending;
    expect(storage.updates.length).toBe(writes);
    expect((await storage.reopen()).getPages()[0]!.name).toBe(
      'Pending decision',
    );
  });
  it('retains remote changes after a rejected atomic and keeps the next edit replayable', async () => {
    const storage = rig();
    const doc = await storage.open();
    const page = doc.getPages()[0]!;
    const originalName = page.name;
    let failedName: string | undefined;
    await expect(
      doc.atomic('Failed body', async () => {
        doc.renamePage(page.id, 'Must disappear');
        failedName = doc.getPage(page.id)?.name;
        await Promise.resolve();
        throw new Error('failed body');
      }),
    ).rejects.toThrow('Failed body');
    expect(failedName).toBe('Must disappear');
    expect(doc.getPage(page.id)?.name).toBe(originalName);
    await doc.atomic('Success', () =>
      doc.renamePage(page.id, 'Next valid edit'),
    );
    expect(doc.getPage(page.id)?.name).toBe('Next valid edit');
    expect(storage.prefixHasMissingStructs).not.toContain(true);

    const persisted = new Y.Doc();
    try {
      for (const update of storage.updates) Y.applyUpdate(persisted, update);
      const pages = persisted.getMap<Y.Map<unknown>>(PAGES);
      expect(pages.get(page.id)?.get(SYS_NAME)).toBe('Next valid edit');
      expect(persisted.store.pendingStructs).toBeNull();
    } finally {
      persisted.destroy();
    }

    const remote = new Y.Doc();
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc.ydoc));
      await expect(
        doc.atomic('Failed with remote update', async () => {
          doc.renamePage(page.id, 'Failed');
          remote.getMap('meta').set('test:independent', true);
          Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(remote));
          throw new Error('stop');
        }),
      ).rejects.toThrow();
      expect(doc.getPage(page.id)?.name).toBe('Next valid edit');
      const reopened = await storage.reopen();
      expect(reopened.getPage(page.id)?.name).toBe('Next valid edit');
      expect(reopened.ydoc.getMap('meta').get('test:independent')).toBe(true);
      expect(reopened.ydoc.store.pendingStructs).toBeNull();
    } finally {
      remote.destroy();
    }
  });
  it('writes one complete bundle for nested atomics before resolving the action', async () => {
    const storage = rig();
    const doc = await storage.open();
    const before = storage.updates.length;
    await doc.atomic('Outer', async () => {
      doc.renamePage(doc.getPages()[0]!.id, 'Outer');
      await doc.atomic('Inner', () =>
        doc.ydoc.getMap('meta').set('test:nested', 'inner'),
      );
    });
    expect(storage.updates).toHaveLength(before + 1);
    expect(
      (await storage.reopen()).ydoc.getMap('meta').get('test:nested'),
    ).toBe('inner');
  });
});
it('keeps an acknowledged edit when a publication observer fails', async () => {
  const storage = rig();
  const doc = await storage.open();
  const original = AtomicContext.prototype.finalizeCommit;
  const failure = vi
    .spyOn(AtomicContext.prototype, 'finalizeCommit')
    .mockImplementationOnce(function (this: AtomicContext) {
      original.call(this);
      throw new Error('observer failed');
    });
  try {
    await expect(
      doc.atomic('Saved', () =>
        doc.renamePage(doc.getPages()[0]!.id, 'Acknowledged'),
      ),
    ).rejects.toMatchObject({ rolledBack: false });
    expect(doc.getPages()[0]!.name).toBe('Acknowledged');
    expect((await storage.reopen()).getPages()[0]!.name).toBe('Acknowledged');
  } finally {
    failure.mockRestore();
  }
});
it('keeps the compensated clock bundle after a known disk failure', async () => {
  const storage = rig();
  const doc = await storage.open();
  const original = doc.getPages()[0]!.name;
  storage.failNextWrite('not-committed');
  await expect(
    doc.atomic('Rejected', () =>
      doc.renamePage(doc.getPages()[0]!.id, 'Failed write'),
    ),
  ).rejects.toMatchObject({ rolledBack: true });
  expect(doc.getPages()[0]!.name).toBe(original);
  await doc.flushPersistence();
  await doc.atomic('Valid', () =>
    doc.renamePage(doc.getPages()[0]!.id, 'After recovery'),
  );
  const reopened = await storage.reopen();
  expect(reopened.getPages()[0]!.name).toBe('After recovery');
  expect(reopened.ydoc.store.pendingStructs).toBeNull();
});
it('waits for an accepted async action before closing its document', async () => {
  const storage = rig();
  const doc = await storage.open();
  let release!: () => void;
  const pause = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = false;
  const action = doc.atomic('Pending action', async () => {
    started = true;
    await pause;
    doc.renamePage(doc.getPages()[0]!.id, 'Finished before close');
  });
  void action.catch(() => {});
  await vi.waitFor(() => expect(started).toBe(true));
  let closed = false;
  const closing = doc.destroy().then(() => {
    closed = true;
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(closed).toBe(false);
  } finally {
    release();
    await action.catch(() => {});
    await closing;
  }
  expect((await storage.reopen()).getPages()[0]!.name).toBe(
    'Finished before close',
  );
});
it('never acknowledges an atomic before its queued direct-edit dependencies', async () => {
  const storage = rig();
  const doc = await storage.open();
  const pageId = doc.getPages()[0]!.id;
  storage.holdWrites();
  doc.renamePage(pageId, 'First direct edit');
  await Promise.resolve();
  doc.renamePage(pageId, 'Second direct edit');
  const atomic = doc.atomic('Dependent action', () =>
    doc.renamePage(pageId, 'Atomic edit'),
  );
  await Promise.resolve();
  await Promise.resolve();
  storage.releaseWrites();
  await atomic;
  await doc.flushPersistence();
  expect(storage.prefixHasMissingStructs).not.toContain(true);
});
