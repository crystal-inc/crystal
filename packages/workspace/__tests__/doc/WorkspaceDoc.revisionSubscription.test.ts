import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '../../src/testing';

describe('WorkspaceDoc revision subscriptions', () => {
  it('observes scene, page, history, and resource changes from Yjs transaction boundaries', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'revision-observation' });
    const snapshots = [] as ReturnType<typeof doc.captureSnapshot>[];
    const unsubscribe = doc.subscribeRevision((snapshot) => snapshots.push(snapshot));
    const expectNotification = (write: () => void): void => {
      const before = snapshots.length;
      const previousRevision = snapshots.at(-1)?.revision ?? doc.captureSnapshot().revision;
      write();
      expect(snapshots).toHaveLength(before + 1);
      expect(snapshots.at(-1)?.workspaceId).toBe('revision-observation');
      expect(snapshots.at(-1)?.revision).not.toBe(previousRevision);
    };
    const expectHistoryNotification = (write: () => void): void => {
      const before = snapshots.length;
      const previousRevision = snapshots.at(-1)?.revision;
      write();
      expect(snapshots.length).toBeGreaterThan(before);
      expect(snapshots.at(-1)?.workspaceId).toBe('revision-observation');
      expect(snapshots.at(-1)?.revision).not.toBe(previousRevision);
    };

    const firstPage = doc.getPages()[0]!;
    expectNotification(() => firstPage.sceneGraph.addNode(createTestNode('rect')));
    // Y.UndoManager may commit more than one top-level transaction while
    // moving an item between history stacks. The subscription contract is one
    // notification per committed transaction, not one per history command.
    expectHistoryNotification(() => doc.undo.undo());
    expectHistoryNotification(() => doc.undo.redo());

    let secondPageId = '';
    expectNotification(() => { secondPageId = doc.addPage('Second'); });
    expectNotification(() => doc.reorderPages([secondPageId, firstPage.id]));
    expectNotification(() => doc.removePage(secondPageId));
    expectNotification(() => doc.addImage('image-1', new Uint8Array([1, 2, 3])));
    expectNotification(() => doc.addFont({ id: 'font-1', family: 'Inter', weight: 400, italic: false, bytes: new Uint8Array([4, 5, 6]) }));

    unsubscribe();
    const observedBeforeCleanup = snapshots.length;
    doc.addImage('image-2', new Uint8Array([7, 8, 9]));
    expect(snapshots).toHaveLength(observedBeforeCleanup);

    await doc.destroy();
  });

  it('emits once for one outer transaction, even when several document fields change', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'revision-outer-transaction' });
    const snapshots = [] as ReturnType<typeof doc.captureSnapshot>[];
    const unsubscribe = doc.subscribeRevision((snapshot) => snapshots.push(snapshot));

    WorkspaceTesting.runYTransaction(doc, () => {
      doc.addPage('Second');
      doc.addImage('image-1', new Uint8Array([1, 2, 3]));
      doc.addFont({ id: 'font-1', family: 'Inter', weight: 400, italic: false, bytes: new Uint8Array([4, 5, 6]) });
    });

    expect(snapshots).toHaveLength(1);
    unsubscribe();
    await doc.destroy();
  });

  it('emits one changed revision for a remote update applied through the test seam', async () => {
    const target = await WorkspaceTesting.open({ workspaceId: 'revision-remote-target' });
    const source = await WorkspaceTesting.open({ workspaceId: 'revision-remote-source' });
    source.addImage('remote-image', new Uint8Array([1, 2, 3]));

    const snapshots = [] as ReturnType<typeof target.captureSnapshot>[];
    const unsubscribe = target.subscribeRevision((snapshot) => snapshots.push(snapshot));
    const previousRevision = target.captureSnapshot().revision;

    WorkspaceTesting.applyYUpdate(target, source.captureSnapshot().update);

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.revision).not.toBe(previousRevision);

    unsubscribe();
    await source.destroy();
    await target.destroy();
  });
});
