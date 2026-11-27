import { describe, expect, it, vi } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { WorkspaceTesting } from '../../src/testing';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import {
  insertNodeForest,
  insertNodeForestInSlices,
} from '../../src/operations/insertNodeForest';

/** A frame with rows of rects, parents first, plus one degenerate leaf. */
function forest(): BaseNode[] {
  const nodes: BaseNode[] = [];
  const root = createNode('frame', {
    transform: { width: 800, height: 800 },
  });
  root.id = 'root';
  nodes.push(root);
  for (let r = 0; r < 20; r++) {
    const row = createNode('frame', { transform: { width: 800, height: 40 } });
    row.id = `row-${r}`;
    row.parentId = root.id;
    nodes.push(row);
    for (let c = 0; c < 20; c++) {
      const rect = createNode('rect', {
        transform: { x: c * 40, width: 30, height: 30 },
      });
      rect.id = `rect-${r}-${c}`;
      rect.parentId = row.id;
      nodes.push(rect);
    }
  }
  const empty = createNode('rect', { transform: { width: 0, height: 0 } });
  empty.id = 'empty';
  empty.parentId = root.id;
  nodes.push(empty);
  return nodes;
}

async function dump(write: (doc: WorkspaceDoc) => Promise<void>) {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  await write(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const nodes = [...graph.getAllNodes().values()]
    .map((node) => [node.id, node.parentId, graph.getChildIds(node.id)])
    .sort();
  return { doc, nodes };
}

describe('insertNodeForestInSlices', () => {
  it('writes the same forest as one insert, yielding between slices, as one undo step', async () => {
    const whole = await dump((doc) =>
      doc.atomic('Insert', () =>
        insertNodeForest(doc.getPages()[0]!.sceneGraph, forest()),
      ),
    );
    let yields = 0;
    const sliced = await dump((doc) =>
      doc.atomic('Insert', () =>
        insertNodeForestInSlices(doc.getPages()[0]!.sceneGraph, forest(), {
          budgetMs: 0,
          yield: async () => {
            yields += 1;
          },
        }),
      ),
    );
    expect(sliced.nodes).toEqual(whole.nodes);
    expect(sliced.nodes.some(([id]) => id === 'empty')).toBe(false);
    expect(yields).toBeGreaterThan(1);

    await sliced.doc.undo.undoAsync();
    expect(sliced.doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(0);
    await whole.doc.destroy();
    await sliced.doc.destroy();
  });

  it('leaves out what lies under a node removed between slices', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    let yields = 0;
    await insertNodeForestInSlices(graph, forest(), {
      budgetMs: 0,
      yield: async () => {
        yields += 1;
        // The user deletes a row, then the whole frame, while it lands.
        if (yields === 30) graph.removeNode('row-0');
        if (yields === 100) graph.removeNode('root');
      },
    });
    expect(yields).toBeGreaterThan(100);
    expect(graph.getAllNodes().size).toBe(0);
    await doc.destroy();
  });

  it('keeps a slice inside its budget with the commit that follows its adds', async () => {
    // A scene whose adds cost 1 ms each and whose batch then costs 0.5 ms per
    // node it added (the shadow rebuild, the transaction's observers).
    let clock = 0;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const added: string[] = [];
    let inBatch = 0;
    const scene = {
      getNode: (id: string) => (added.includes(id) ? {} : undefined),
      addNode: (node: BaseNode) => {
        added.push(node.id);
        inBatch += 1;
        clock += 1;
      },
      batchUpdate: (fn: () => void) => {
        inBatch = 0;
        fn();
        clock += 0.5 * inBatch;
      },
    } as unknown as SceneGraphLike;
    const slices: number[] = [];
    let sliceStarted = 0;
    try {
      await insertNodeForestInSlices(scene, forest(), {
        budgetMs: 8,
        yield: async () => {
          slices.push(clock - sliceStarted);
          sliceStarted = clock;
        },
      });
    } finally {
      now.mockRestore();
    }
    expect(added).toEqual(
      forest()
        .map((node) => node.id)
        .filter((id) => id !== 'empty'),
    );
    // Before the commit's cost is known, a slice reserves what its adds cost;
    // every slice keeps the commit inside the budget, overshooting by one
    // node at most, as adds do.
    expect(slices[0]).toBeGreaterThanOrEqual(8 / 2);
    for (const ms of slices) expect(ms).toBeLessThanOrEqual(8 + 1.5);
  });
});
