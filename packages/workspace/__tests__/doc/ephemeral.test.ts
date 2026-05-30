import { describe, it, expect } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';

describe('WorkspaceDoc.ephemeral', () => {
  it('runs async writes that do NOT land on the undo stack', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'eph-1' });
    const graph = doc.getPages()[0]!.sceneGraph;
    const baseUndo = doc.undo.undoStackLength;

    const id = await doc.ephemeral(async () => {
      const n = createNode('frame');
      graph.addNode(n, null);
      return n.id;
    });

    expect(graph.getNode(id)).toBeTruthy(); // the write happened
    expect(doc.undo.undoStackLength).toBe(baseUndo); // but nothing tracked
  });
});
