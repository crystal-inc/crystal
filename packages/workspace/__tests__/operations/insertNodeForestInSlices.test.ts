import { describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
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
});
