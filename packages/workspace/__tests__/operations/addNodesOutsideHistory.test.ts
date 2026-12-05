import { describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { wrapInContainer } from '@repo/engine/operations';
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

  it('undoes a user action that changed them with other nodes as a whole', async () => {
    const { doc, page, graph } = await open();
    const outside = addNodesOutsideHistory(doc, page.id, [frame(100)]);
    const [id] = outside.ids();
    const other = frame(300);
    await doc.atomic('Add', () => graph.addNode(other, null));
    let wrapper: string | null = null;
    await doc.atomic('Wrap', () => {
      wrapper = wrapInContainer(graph, [id!, other.id], 'frame');
    });
    expect(graph.getNode(id!)!.parentId).toBe(wrapper);
    await doc.undo.undoAsync();
    // Not left under a wrapper that is gone, at its local position.
    expect(graph.getNode(wrapper!)).toBeUndefined();
    expect(graph.getNode(id!)!.parentId).toBeNull();
    expect(graph.getNode(id!)!.components.transform).toMatchObject({
      x: 100,
      y: 0,
    });
    expect(graph.getNode(other.id)!.parentId).toBeNull();
    await doc.undo.redoAsync();
    expect(graph.getNode(id!)!.parentId).toBe(wrapper);
    expect(graph.getNode(other.id)!.parentId).toBe(wrapper);
    // Its removal still never enters history.
    outside.remove();
    await doc.undo.undoAsync();
    expect(graph.getNode(id!)).toBeUndefined();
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

  it('removes only its own nodes: what the user put inside them stays', async () => {
    const { doc, page, graph } = await open();
    const outer = createNode('frame', {
      transform: { x: 50, y: 60, width: 400, height: 400 },
    });
    await doc.atomic('Add', () => graph.addNode(outer, null));
    const outside = addNodesOutsideHistory(doc, page.id, [frame(100)]);
    const [id] = outside.ids();
    const nested = frame(0);
    outside.add([nested]);
    const note = createNode('rect', {
      transform: { x: 10, y: 20, width: 20, height: 20 },
    });
    const deep = createNode('rect', {
      transform: { x: 5, y: 5, width: 10, height: 10 },
    });
    await doc.atomic('Arrange', () => {
      graph.moveNode(id!, outer.id);
      graph.moveNode(nested.id, id!);
      graph.addNode(note, id!);
      graph.addNode(deep, nested.id);
    });
    outside.remove();
    expect(graph.getNode(id!)).toBeUndefined();
    expect(graph.getNode(nested.id)).toBeUndefined();
    // Lifted to where their frame sat, in the same place on the canvas.
    expect(graph.getNode(note.id)!.parentId).toBe(outer.id);
    expect(graph.getNode(deep.id)!.parentId).toBe(outer.id);
    expect(graph.getNode(note.id)!.components.transform).toMatchObject({
      x: 110,
      y: 20,
    });
    expect(graph.getNode(deep.id)!.components.transform).toMatchObject({
      x: 105,
      y: 5,
    });
    await doc.destroy();
  });

  it('keeps them out on whichever page they move to', async () => {
    const { doc, page, graph } = await open();
    const otherPageId = doc.addPage('Other');
    const other = doc.getPage(otherPageId)!.sceneGraph;
    const depth = doc.undo.history.undoDepth;
    addNodesOutsideHistory(doc, page.id, [frame()]);
    const [id] = graph.getAllNodes().keys();
    // A move to another page keeps the node's id.
    await doc.atomic('Move to page', () => {
      const node = graph.getNode(id!)!;
      graph.removeNode(id!);
      other.addNode({ ...node, parentId: null }, null);
    });
    await doc.atomic('Move', () =>
      other.updateComponent(id!, 'transform', { x: 90 }),
    );
    expect(doc.undo.history.undoDepth).toBe(depth);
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
