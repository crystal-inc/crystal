import { describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '../../src/testing';

describe('WorkspaceDoc revision subscriptions', () => {
  it('observes scene, page, history, and resource changes from Yjs transaction boundaries', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'revision-observation',
    });
    const revisions: string[] = [];
    const unsubscribe = doc.subscribeRevision(() =>
      revisions.push(doc.getRevision()),
    );
    const expectNotification = (write: () => void): void => {
      const before = revisions.length;
      const previousRevision = revisions.at(-1) ?? doc.getRevision();
      write();
      expect(revisions).toHaveLength(before + 1);
      expect(revisions.at(-1)).not.toBe(previousRevision);
      expect(revisions.at(-1)).toBe(doc.getRevision());
    };
    const expectHistoryNotification = (write: () => void): void => {
      const before = revisions.length;
      const previousRevision = revisions.at(-1);
      write();
      expect(revisions.length).toBeGreaterThan(before);
      expect(revisions.at(-1)).not.toBe(previousRevision);
    };

    const firstPage = doc.getPages()[0]!;
    expectNotification(() =>
      firstPage.sceneGraph.addNode(createTestNode('rect')),
    );
    // Y.UndoManager may commit more than one top-level transaction while
    // moving an item between history stacks. The subscription contract is one
    // notification per committed transaction, not one per history command.
    expectHistoryNotification(() => doc.undo.undo());
    expectHistoryNotification(() => doc.undo.redo());

    let secondPageId = '';
    expectNotification(() => {
      secondPageId = doc.addPage('Second');
    });
    expectNotification(() => doc.reorderPages([secondPageId, firstPage.id]));
    expectNotification(() => doc.removePage(secondPageId));
    expectNotification(() =>
      doc.addImage('image-1', new Uint8Array([1, 2, 3])),
    );
    expectNotification(() =>
      doc.addFont({
        id: 'font-1',
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: new Uint8Array([4, 5, 6]),
      }),
    );

    unsubscribe();
    const observedBeforeCleanup = revisions.length;
    doc.addImage('image-2', new Uint8Array([7, 8, 9]));
    expect(revisions).toHaveLength(observedBeforeCleanup);

    await doc.destroy();
  });

  it('never materializes the render payload while observing changes', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'revision-observation-cost',
    });
    const captureSnapshot = vi.spyOn(doc, 'captureSnapshot');
    const unsubscribe = doc.subscribeRevision(() => undefined);

    const page = doc.getPages()[0]!;
    for (let index = 0; index < 10; index += 1) {
      page.sceneGraph.addNode(createTestNode('rect'));
    }
    doc.addImage('image-1', new Uint8Array(64_000));

    // Observation fires on every keystroke and every layout frame, so it must
    // stay independent of document size. `captureSnapshot` serializes the whole
    // document — reaching for it here is what made the hot path O(document).
    expect(captureSnapshot).not.toHaveBeenCalled();

    unsubscribe();
    captureSnapshot.mockRestore();
    await doc.destroy();
  });

  it('keeps the revision a fixed-size identity as the document grows', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'revision-identity',
    });
    const page = doc.getPages()[0]!;

    const emptyRevision = doc.getRevision();
    doc.addImage('image-1', new Uint8Array(256_000));
    const loadedRevision = doc.getRevision();

    expect(loadedRevision).not.toBe(emptyRevision);
    expect(loadedRevision).toHaveLength(emptyRevision.length);
    expect(doc.getRevision()).toBe(loadedRevision);

    // Deletion is content too: a state vector alone would not move here.
    const node = createTestNode('rect');
    page.sceneGraph.addNode(node);
    const withNode = doc.getRevision();
    page.sceneGraph.removeNode(node.id);

    expect(doc.getRevision()).not.toBe(withNode);
    expect(doc.getRevision()).not.toBe(loadedRevision);

    await doc.destroy();
  });

  it('emits once for one outer transaction, even when several document fields change', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'revision-outer-transaction',
    });
    const revisions: string[] = [];
    const unsubscribe = doc.subscribeRevision(() =>
      revisions.push(doc.getRevision()),
    );

    WorkspaceTesting.runYTransaction(doc, () => {
      doc.addPage('Second');
      doc.addImage('image-1', new Uint8Array([1, 2, 3]));
      doc.addFont({
        id: 'font-1',
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: new Uint8Array([4, 5, 6]),
      });
    });

    expect(revisions).toHaveLength(1);
    unsubscribe();
    await doc.destroy();
  });

  it('signals subscribers without computing the revision, and memoizes it per state', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'revision-shared-fanout',
    });
    const getRevision = vi.spyOn(doc, 'getRevision');
    const counts = [0, 0, 0, 0];
    const unsubscribes = counts.map((_, index) =>
      doc.subscribeRevision(() => {
        counts[index] = (counts[index] ?? 0) + 1;
      }),
    );
    const read = vi.spyOn(
      (doc as unknown as { yjsRevision: { read(): string } }).yjsRevision,
      'read',
    );
    const page = doc.getPages()[0]!;
    for (let index = 0; index < 5; index += 1)
      page.sceneGraph.addNode(createTestNode('rect'));

    expect(counts).toEqual([5, 5, 5, 5]);
    expect(getRevision).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    const revision = doc.getRevision();
    expect(doc.getRevision()).toBe(revision);

    for (const unsubscribe of unsubscribes) unsubscribe();
    await doc.destroy();
  });

  it('emits one changed revision for a remote update applied through the test seam', async () => {
    const target = await WorkspaceTesting.open({
      workspaceId: 'revision-remote-target',
    });
    const source = await WorkspaceTesting.open({
      workspaceId: 'revision-remote-source',
    });
    source.addImage('remote-image', new Uint8Array([1, 2, 3]));

    const revisions: string[] = [];
    const unsubscribe = target.subscribeRevision(() =>
      revisions.push(target.getRevision()),
    );
    const previousRevision = target.getRevision();

    WorkspaceTesting.applyYUpdate(target, source.captureSnapshot().update);

    expect(revisions).toHaveLength(1);
    expect(revisions[0]).not.toBe(previousRevision);

    unsubscribe();
    await source.destroy();
    await target.destroy();
  });
});
