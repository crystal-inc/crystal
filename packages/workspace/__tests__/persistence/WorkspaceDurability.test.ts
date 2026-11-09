import { bindWorkspaceRoots } from '../../src/design-document/workspaceRoots';
import * as Y from 'yjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDurabilityRig } from './_durabilityRig';
const rigs: ReturnType<typeof createDurabilityRig>[] = [];
const rig = () => {
  const value = createDurabilityRig();
  rigs.push(value);
  return value;
};
afterEach(async () => {
  await Promise.all(rigs.splice(0).map((value) => value.destroy()));
});
describe('disk-bound WorkspaceDoc', () => {
  it('replays all roots and direct text transactions from journal bytes', async () => {
    const storage = rig();
    const doc = await storage.open();
    const pageId = doc.getPages()[0]!.id;
    await doc.atomic('Rename', () => doc.renamePage(pageId, 'Saved'));
    const text = new Y.Text();
    bindWorkspaceRoots(doc.ydoc).pages.get(pageId)!.set('test:text', text);
    text.insert(0, 'Typed without atomic');
    doc.pluginData.writeShared({
      targetId: pageId,
      namespace: 'test',
      key: 'note',
      value: 'plugin value',
    });
    const group = doc.addPageGroup('My group', 'blue', [pageId]);
    doc.addImage('image-1', new Uint8Array([9, 8, 7]));
    await doc.flushPersistence();
    const reopened = await storage.reopen();
    expect(reopened.getPages()[0]!.name).toBe('Saved');
    expect(
      String(
        bindWorkspaceRoots(reopened.ydoc).pages.get(pageId)!.get('test:text'),
      ),
    ).toBe('Typed without atomic');
    expect(reopened.pluginData.readShared(pageId, 'test', 'note')).toBe(
      'plugin value',
    );
    expect(reopened.getPageGroups().map((item) => item.id)).toContain(group);
    expect(reopened.getImage('image-1')).toEqual(new Uint8Array([9, 8, 7]));
    expect(reopened.ydoc.store.pendingStructs).toBeNull();
  });
  it('persists undo and redo through the same queue', async () => {
    const storage = rig();
    const doc = await storage.open();
    const page = doc.getPages()[0]!;
    await doc.atomic('Rename', () => doc.renamePage(page.id, 'Changed'));
    await doc.undo.undo();
    await doc.flushPersistence();
    expect((await storage.reopen()).getPages()[0]!.name).toBe(page.name);
  });
  it('retains a direct edit on disk failure and retries it without issuing a false receipt', async () => {
    const storage = rig();
    const doc = await storage.open();
    const count = storage.receipts.size;
    storage.failNextWrite('not-committed');
    doc.renamePage(doc.getPages()[0]!.id, 'Retained');
    await vi.waitFor(() =>
      expect(storage.provider.getSnapshot().phase).toBe('blocked'),
    );
    expect(storage.receipts.size).toBe(count);
    await doc.flushPersistence();
    expect((await storage.reopen()).getPages()[0]!.name).toBe('Retained');
  });
  it('does not retain observers or accept late updates after destroy', async () => {
    const storage = rig();
    const doc = await storage.open();
    const detached = doc.ydoc;
    await doc.destroy();
    const count = storage.updates.length;
    Y.transact(detached, () => detached.getMap('late').set('value', 1));
    await Promise.resolve();
    expect(storage.updates.length).toBe(count);
  });
});
it('persists redo and embedded font bytes', async () => {
  const storage = rig();
  const doc = await storage.open();
  const pageId = doc.getPages()[0]!.id;
  await doc.atomic('Rename', () => doc.renamePage(pageId, 'Redone'));
  await doc.undo.undo();
  await doc.undo.redo();
  doc.addFont({
    id: 'font-1',
    family: 'Test',
    weight: 400,
    italic: false,
    bytes: new Uint8Array([1, 3, 5]),
  });
  await doc.flushPersistence();
  const reopened = await storage.reopen();
  expect(reopened.getPages()[0]!.name).toBe('Redone');
  expect(reopened.getFont('font-1')?.bytes).toEqual(new Uint8Array([1, 3, 5]));
});
it('retains an already arriving raw text transaction while normal authoring is paused', async () => {
  const storage = rig();
  const doc = await storage.open();
  const pageId = doc.getPages()[0]!.id;
  const text = new Y.Text();
  bindWorkspaceRoots(doc.ydoc).pages.get(pageId)!.set('test:text', text);
  await doc.flushPersistence();
  storage.failNextWrite('not-committed');
  doc.renamePage(pageId, 'Before pause');
  await vi.waitFor(() =>
    expect(storage.provider.getSnapshot().phase).toBe('blocked'),
  );
  expect(() => doc.renamePage(pageId, 'Blocked authoring')).toThrow();
  // The editor closes its input gate, but an already arriving Yjs callback must remain replayable.
  expect(() => text.insert(0, 'Late accepted text')).not.toThrow();
  expect(doc.ydoc._transaction).toBeNull();
  await doc.flushPersistence();
  const reopened = await storage.reopen();
  expect(
    String(
      bindWorkspaceRoots(reopened.ydoc).pages.get(pageId)!.get('test:text'),
    ),
  ).toBe('Late accepted text');
  expect(reopened.getPages()[0]!.name).toBe('Before pause');
});
