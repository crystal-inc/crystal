import { describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../../src/testing';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { addNodesOutsideHistory } from '../../src/operations/addNodesOutsideHistory';

const frame = (x = 0): BaseNode =>
  createNode('frame', { transform: { x, y: 0, width: 100, height: 100 } });

async function open() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  return { doc, page, graph: page.sceneGraph };
}

const ids = (doc: WorkspaceDoc) =>
  [...doc.getPages()[0]!.sceneGraph.getAllNodes().keys()].sort();

describe('addNodesOutsideHistory', () => {
  it('adds without an undo entry and keeps the redo stack', async () => {
    const { doc, page, graph } = await open();
    const user = frame(500);
    await doc.atomic('Add', () => graph.addNode(user, null));
    await doc.undo.undoAsync();
    const outside = addNodesOutsideHistory(doc, page.id, [frame()]);
    const [id] = outside.ids();
    expect(graph.getNode(id!)).toBeDefined();
    expect(doc.undo.history.undoDepth).toBe(0);
    expect(doc.undo.peekRedoLabel()).toBe('Add');
    await doc.undo.redoAsync();
    expect(ids(doc)).toEqual([id, user.id].sort());
    await doc.destroy();
  });

  it("keeps the user's own edits of them out of history too", async () => {
    const { doc, page, graph } = await open();
    const outside = addNodesOutsideHistory(doc, page.id, [frame()]);
    const [id] = outside.ids();
    await doc.atomic('Move', () =>
      graph.updateComponent(id!, 'transform', { x: 40 }),
    );
    expect(doc.undo.history.undoDepth).toBe(0);
    // Deleted together with an ordinary node: undo restores only that one.
    const other = frame(300);
    await doc.atomic('Add', () => graph.addNode(other, null));
    await doc.atomic('Delete', () => {
      graph.removeNode(id!);
      graph.removeNode(other.id);
    });
    await doc.undo.undoAsync();
    expect(ids(doc)).toEqual([other.id]);
    await doc.undo.redoAsync();
    await doc.undo.undoAsync();
    expect(ids(doc)).toEqual([other.id]);
    await doc.destroy();
  });

  it('adds more, writes and removes them outside history', async () => {
    const { doc, page, graph } = await open();
    const outside = addNodesOutsideHistory(doc, page.id, [frame()]);
    const more = frame(200);
    outside.add([more]);
    outside.write(() =>
      graph.updateComponent(more.id, 'transform', { width: 300 }),
    );
    expect(outside.ids()).toHaveLength(2);
    expect(graph.getNode(more.id)!.components.transform.width).toBe(300);
    outside.remove();
    expect(ids(doc)).toEqual([]);
    expect(doc.undo.history.undoDepth).toBe(0);
    expect(doc.undo.history.redoDepth).toBe(0);
    await doc.destroy();
  });

  it('writes as the user: authored geometry, not a derived change', async () => {
    const { doc, page, graph } = await open();
    const kinds: string[] = [];
    const stop = graph.subscribeAll(
      (_dirty, batch) => kinds.push(batch.source.kind),
      { causal: true },
    );
    addNodesOutsideHistory(doc, page.id, [frame()]);
    stop();
    expect(kinds).toEqual(['local-authored']);
    await doc.destroy();
  });
});
