import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '../src/design-document/WorkspaceDoc';

async function fixture(workspaceId: string, historyLength = 100) {
  const doc = await WorkspaceDoc.createEphemeral({ workspaceId });
  const graph = doc.getPages()[0]!.sceneGraph;
  const node = createNode('rect');
  await doc.ephemeral(() => graph.addNode(node));
  for (let step = 1; step <= historyLength; step++) {
    await doc.atomic(`move-${step}`, () =>
      graph.updateComponent(node.id, 'transform', { x: step }),
    );
  }
  return { doc, graph, id: node.id };
}

describe('atomic actions at the undo history limit', () => {
  it.each([
    { historyLength: 99, splitTransaction: false, oldestPosition: 0 },
    { historyLength: 99, splitTransaction: true, oldestPosition: 0 },
    { historyLength: 100, splitTransaction: false, oldestPosition: 0 },
    { historyLength: 100, splitTransaction: true, oldestPosition: 0 },
    { historyLength: 101, splitTransaction: false, oldestPosition: 1 },
    { historyLength: 101, splitTransaction: true, oldestPosition: 1 },
  ])(
    'retains $historyLength prior moves on rollback (split transaction: $splitTransaction)',
    async ({ historyLength, splitTransaction, oldestPosition }) => {
      const { doc, graph, id } = await fixture(
        `cap-rollback-${historyLength}-${splitTransaction}`,
        historyLength,
      );
      try {
        await expect(
          doc.atomic('failed-move', async () => {
            graph.updateComponent(id, 'transform', { x: 999 });
            if (splitTransaction) {
              doc.undo.stopCapturing();
              await Promise.resolve();
              graph.updateComponent(id, 'transform', { x: 1000 });
            }
            throw new Error('intentional action failure');
          }),
        ).rejects.toThrow('failed-move');

        expect(graph.getNode(id)!.components.transform.x).toBe(historyLength);
        expect(doc.undo.undoStackLength).toBe(historyLength - oldestPosition);
        expect(doc.undo.canRedo()).toBe(false);
        for (let step = historyLength - 1; step >= oldestPosition; step--) {
          await doc.undo.undoAsync();
          expect(graph.getNode(id)!.components.transform.x).toBe(step);
        }
        for (let step = oldestPosition + 1; step <= historyLength; step++) {
          await doc.undo.redoAsync();
          expect(graph.getNode(id)!.components.transform.x).toBe(step);
        }
      } finally {
        await doc.destroy();
      }
    },
  );

  it('caps committed multi-transaction actions without losing their newest undo entries', async () => {
    const { doc, graph, id } = await fixture('cap-commit');
    try {
      await doc.atomic('successful-move', async () => {
        graph.updateComponent(id, 'transform', { x: 101 });
        doc.undo.stopCapturing();
        await Promise.resolve();
        graph.updateComponent(id, 'transform', { x: 102 });
      });

      expect(doc.undo.undoStackLength).toBe(100);
      for (let step = 101; step >= 2; step--) {
        await doc.undo.undoAsync();
        expect(graph.getNode(id)!.components.transform.x).toBe(step);
      }
      expect(doc.undo.canUndo()).toBe(false);
      await doc.undo.undoAsync();
      expect(graph.getNode(id)!.components.transform.x).toBe(2);
    } finally {
      await doc.destroy();
    }
  });
});
