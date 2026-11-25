import { describe, expect, it } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../../src/testing';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';

function rect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: id,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

const open = () => WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
const graphOf = (doc: WorkspaceDoc) => doc.getPages()[0]!.sceneGraph;
const ids = (doc: WorkspaceDoc) =>
  [...graphOf(doc).getAllNodes().keys()].sort();

describe('held action', () => {
  it('lands its writes as one undo entry when committed, above actions made meanwhile', async () => {
    const doc = await open();
    const graph = graphOf(doc);
    const held = doc.holdAction('Import');
    held.write(() => graph.addNode(rect('a')));
    // Another action meanwhile neither waits nor joins the held one.
    await doc.atomic('Add', () => graph.addNode(rect('user')));
    held.write(() => graph.addNode(rect('b')));
    expect(doc.undo.peekUndoLabel()).toBe('Add');
    expect(held.commit()).toBe(true);
    expect(doc.undo.peekUndoLabel()).toBe('Import');

    await doc.undo.undoAsync();
    expect(ids(doc)).toEqual(['user']);
    await doc.undo.redoAsync();
    expect(ids(doc)).toEqual(['a', 'b', 'user']);
    await doc.destroy();
  });

  it('leaves the undo and redo stacks alone until it lands', async () => {
    const doc = await open();
    const graph = graphOf(doc);
    await doc.atomic('Add', () => graph.addNode(rect('user')));
    const held = doc.holdAction('Import');
    await doc.undo.undoAsync();
    held.write(() => graph.addNode(rect('a')));
    expect(doc.undo.history.undoDepth).toBe(0);
    expect(doc.undo.peekRedoLabel()).toBe('Add');
    await doc.undo.redoAsync();
    expect(ids(doc)).toEqual(['a', 'user']);
    held.commit();
    await doc.destroy();
  });

  it('writes as the user: authored geometry, not a derived change', async () => {
    const doc = await open();
    const graph = graphOf(doc);
    const kinds: string[] = [];
    const stop = graph.subscribeAll(
      (_dirty, batch) => kinds.push(batch.source.kind),
      { causal: true },
    );
    const held = doc.holdAction('Import');
    held.write(() => graph.addNode(rect('a')));
    held.commit();
    stop();
    expect(kinds).toEqual(['local-authored']);
    await doc.destroy();
  });

  it('discards without touching history', async () => {
    const doc = await open();
    const graph = graphOf(doc);
    const held = doc.holdAction('Import');
    held.write(() => graph.addNode(rect('a')));
    held.discard();
    expect(() => held.write(() => {})).toThrow();
    expect(held.commit()).toBe(false);
    expect(doc.undo.history.undoDepth).toBe(0);
    expect(ids(doc)).toEqual(['a']);
    await doc.destroy();
  });
});
