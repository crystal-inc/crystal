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

  it.each(['takeback-first', 'forget-first'] as const)(
    'after Undo turn, Cmd+Z undoes the user’s own edit the turn wrote over (%s)',
    async (order) => {
      const doc = await open();
      const graph = graphOf(doc);
      await doc.atomic('Add', () => graph.addNode(rect('a')));
      const x = () => graph.getNode('a')!.components.transform.x;
      const setX = (value: number) => graph.updateComponent('a', 'transform', { x: value });
      const agent = { kind: 'agent', label: 'Agent' };
      doc.undo.addTrackedOrigin(agent);
      // User x=1, agent x=2, user x=3, agent x=4; the turn lands on top.
      await doc.atomic('Edit 1', () => setX(1));
      const turn = doc.undo.holdAction(agent, { includeExcluded: false });
      doc.ydoc.transact(() => setX(2), agent);
      await doc.atomic('Edit 3', () => setX(3));
      doc.ydoc.transact(() => setX(4), agent);
      turn.commit({ keepRedo: true });
      // The server's compensation arrives as a write outside history.
      const takeBack = () => doc.ydoc.transact(() => setX(3), { kind: 'remote' });
      if (order === 'takeback-first') takeBack();
      expect(doc.undo.forgetHeld(turn)).toBe(true);
      if (order === 'forget-first') takeBack();
      expect(doc.undo.peekUndoLabel()).toBe('Edit 3');
      await doc.undo.undoAsync();
      expect(x()).toBe(1);
      await doc.undo.undoAsync();
      expect(x()).toBe(0);
      await doc.destroy();
    },
  );
});
