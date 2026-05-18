import { describe, it, expect } from 'vitest';
import { UNDO_STACK_LIMIT } from '../src/undo/Undo';
import { WorkspaceTesting } from '../src/testing';
import type { BaseNode } from '@repo/engine/nodes';

function rect(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'R',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

describe('Undo', () => {
  it('stack cap trims the oldest entries at UNDO_STACK_LIMIT', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    // `labeledTransact` forces a step boundary per call, so entries don't
    // coalesce and each add produces its own stack item.
    const pushes = UNDO_STACK_LIMIT + 20;
    for (let i = 0; i < pushes; i++) {
      doc.labeledTransact(`step-${i}`, () => {
        page.sceneGraph.addNode(rect(`n${i}`));
      });
    }
    const manager = (doc.undo as unknown as { manager: { undoStack: unknown[] } }).manager;
    expect(manager.undoStack.length).toBe(UNDO_STACK_LIMIT);
    await doc.destroy();
  });

  it('labeledTransact forces a step boundary so mutations don\'t coalesce', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    doc.labeledTransact('first', () => {
      page.sceneGraph.addNode(rect('n1'));
    });
    doc.labeledTransact('second', () => {
      page.sceneGraph.addNode(rect('n2'));
    });

    expect(page.sceneGraph.getNode('n1')).toBeDefined();
    expect(page.sceneGraph.getNode('n2')).toBeDefined();

    doc.undo.undo();
    // Only the second mutation reverts — the boundary prevents coalescing.
    expect(page.sceneGraph.getNode('n2')).toBeUndefined();
    expect(page.sceneGraph.getNode('n1')).toBeDefined();

    doc.undo.undo();
    expect(page.sceneGraph.getNode('n1')).toBeUndefined();
    await doc.destroy();
  });

  it('addToScope covers newly-created pages so node adds there are undoable', async () => {
    // `bootstrapPage` wires `undo.addToScope(page.yNodes)` when a page is
    // added at runtime (via `reconcilePages`). Without it, the UndoManager
    // wouldn't track node mutations on pages created after construction.
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const newPageId = doc.addPage('Extra');
    const page = doc.getPage(newPageId)!;
    doc.labeledTransact('add-node-on-new-page', () => {
      page.sceneGraph.addNode(rect('n1'));
    });
    expect(page.sceneGraph.getNode('n1')).toBeDefined();

    doc.undo.undo();
    expect(page.sceneGraph.getNode('n1')).toBeUndefined();
    await doc.destroy();
  });

  it('ephemeralTransact writes do NOT enter the undo stack', async () => {
    // Contract: gestures use `ephemeralTransact` for live-preview mutations
    // (pointermove), pairing them with a single `labeledTransact` on
    // pointerup. Pressing undo after a gesture must revert the WHOLE
    // gesture to pre-drag state, never individual intermediate ticks.
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;

    const manager = (doc.undo as unknown as { manager: { undoStack: unknown[] } }).manager;
    const stackBefore = manager.undoStack.length;

    // 10 "pointermove ticks" — each mutates the graph via ephemeralTransact.
    for (let i = 0; i < 10; i++) {
      doc.ephemeralTransact(() => {
        if (i === 0) page.sceneGraph.addNode(rect('n1'));
        page.sceneGraph.updateComponent('n1', 'transform', { x: i * 10 });
      });
    }

    expect(manager.undoStack.length).toBe(stackBefore);

    // Pointerup: labeled commit — this one DOES land in the stack.
    doc.labeledTransact('Move', () => {
      page.sceneGraph.updateComponent('n1', 'transform', { x: 100 });
    });

    expect(manager.undoStack.length).toBe(stackBefore + 1);
    await doc.destroy();
  });

  it('peekUndoLabel returns label of top stack item', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    doc.labeledTransact('First', () => page.sceneGraph.addNode(rect('n1')));
    doc.labeledTransact('Second', () => page.sceneGraph.addNode(rect('n2')));
    expect(doc.undo.peekUndoLabel()).toBe('Second');
    doc.undo.undo();
    expect(doc.undo.peekUndoLabel()).toBe('First');
    expect(doc.undo.peekRedoLabel()).toBe('Second');
    await doc.destroy();
  });

  it('undoStackLength reflects the current undo stack depth', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'undo-len' });
    const page = doc.getPages()[0]!;
    expect(doc.undo.undoStackLength).toBe(0);
    doc.labeledTransact('a', () => { page.sceneGraph.addNode(rect('n1')); });
    expect(doc.undo.undoStackLength).toBe(1);
    doc.labeledTransact('b', () => { page.sceneGraph.addNode(rect('n2')); });
    expect(doc.undo.undoStackLength).toBe(2);
    doc.undo.undo();
    expect(doc.undo.undoStackLength).toBe(1);
    await doc.destroy();
  });

  it('clearRedo drops all redo entries without touching undo stack', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'undo-clear-redo' });
    const page = doc.getPages()[0]!;
    // Add three items, undo the last two so the undo stack still has one
    // and the redo stack has two. clearRedo must drop redo but keep undo.
    doc.labeledTransact('a', () => { page.sceneGraph.addNode(rect('n1')); });
    doc.labeledTransact('b', () => { page.sceneGraph.addNode(rect('n2')); });
    doc.labeledTransact('c', () => { page.sceneGraph.addNode(rect('n3')); });
    doc.undo.undo();
    doc.undo.undo();
    expect(doc.undo.canRedo()).toBe(true);
    expect(doc.undo.undoStackLength).toBe(1);

    doc.undo.clearRedo();

    expect(doc.undo.canRedo()).toBe(false);
    // Critical: undo stack must NOT be cleared by clearRedo.
    expect(doc.undo.undoStackLength).toBe(1);
    await doc.destroy();
  });
});
