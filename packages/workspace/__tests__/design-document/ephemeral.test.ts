import { describe, it, expect } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';

describe('WorkspaceDoc.ephemeral', () => {
  it('runs async writes that do NOT land on the undo stack', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'eph-1' });
    const graph = doc.getPages()[0]!.sceneGraph;
    const baseUndo = doc.undo.undoStackLength;

    const id = await doc.ephemeral(async () => {
      const n = createTestNode('frame');
      graph.addNode(n, null);
      return n.id;
    });

    expect(graph.getNode(id)).toBeTruthy(); // the write happened
    expect(doc.undo.undoStackLength).toBe(baseUndo); // but nothing tracked
  });

  it('re-arms undo tracking after the ephemeral fn throws', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'eph-2' });
    const graph = doc.getPages()[0]!.sceneGraph;

    await expect(
      doc.ephemeral(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    // The `finally` must have re-added the tracked origin: a subsequent
    // normal atomic write MUST land on the undo stack.
    const before = doc.undo.undoStackLength;
    await doc.atomic('Add frame', () => {
      graph.addNode(createTestNode('frame'), null);
    });
    expect(doc.undo.undoStackLength).toBe(before + 1);
  });

  it('leaves tracking armed after nested/overlapping ephemerals', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'eph-3' });
    const graph = doc.getPages()[0]!.sceneGraph;

    await doc.ephemeral(async () => {
      graph.addNode(createTestNode('frame'), null);
      await doc.ephemeral(async () => {
        graph.addNode(createTestNode('frame'), null);
      });
    });

    // Both ephemeral writes were untracked; tracking is re-armed only at the
    // outermost unwind, so a following atomic write still records one item.
    const before = doc.undo.undoStackLength;
    await doc.atomic('Add frame', () => {
      graph.addNode(createTestNode('frame'), null);
    });
    expect(doc.undo.undoStackLength).toBe(before + 1);
  });
});
