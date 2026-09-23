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
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

describe('Undo', () => {
  it('exposes undo/redo only during the synchronous Yjs history transaction', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'undo-active-history',
    });
    const page = doc.getPages()[0]!;
    await doc.atomic('add', () => page.sceneGraph.addNode(rect('n1')));
    const observed: Array<'undo' | 'redo' | 'rollback' | null> = [];
    doc.ydoc.on('afterTransaction', () => {
      observed.push(doc.undo.activeHistoryAction);
    });

    expect(doc.undo.activeHistoryAction).toBeNull();
    await doc.undo.undoAsync();
    expect(doc.undo.activeHistoryAction).toBeNull();
    await doc.undo.redoAsync();
    expect(doc.undo.activeHistoryAction).toBeNull();

    // Yjs currently emits two synchronous transactions while moving one item
    // to the redo stack. Every transaction inside the call carries the exact
    // action; no value leaks before or after it.
    expect(observed).toEqual(['undo', 'undo', 'redo']);
    await doc.destroy();
  });

  it('marks internal atomic recovery as rollback rather than attended undo', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'undo-active-rollback',
    });
    const page = doc.getPages()[0]!;
    const observed: Array<string | null> = [];
    doc.ydoc.on('afterTransaction', () => {
      observed.push(doc.undo.activeHistoryAction);
    });

    await expect(
      doc.atomic('doomed', () => {
        page.sceneGraph.addNode(rect('rolled-back'));
        throw new Error('rollback-trigger');
      }),
    ).rejects.toThrow('doomed');

    expect(observed).toContain('rollback');
    expect(observed).not.toContain('undo');
    expect(doc.undo.activeHistoryAction).toBeNull();
    await doc.destroy();
  });

  it('stack cap trims the oldest entries at UNDO_STACK_LIMIT', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    // `atomic` forces a step boundary per call, so entries don't
    // coalesce and each add produces its own stack item.
    const pushes = UNDO_STACK_LIMIT + 20;
    for (let i = 0; i < pushes; i++) {
      await doc.atomic(`step-${i}`, () => {
        page.sceneGraph.addNode(rect(`n${i}`));
      });
    }
    const { manager } = doc.undo;
    expect(manager.undoStack.length).toBe(UNDO_STACK_LIMIT);
    await doc.destroy();
  });

  it("atomic forces a step boundary so mutations don't coalesce", async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    await doc.atomic('first', () => {
      page.sceneGraph.addNode(rect('n1'));
    });
    await doc.atomic('second', () => {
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
    await doc.atomic('add-node-on-new-page', () => {
      page.sceneGraph.addNode(rect('n1'));
    });
    expect(page.sceneGraph.getNode('n1')).toBeDefined();

    doc.undo.undo();
    expect(page.sceneGraph.getNode('n1')).toBeUndefined();
    await doc.destroy();
  });

  it('ephemeralLive writes do NOT enter the undo stack', async () => {
    // Contract: gestures use `ephemeralLive` for live-preview mutations
    // (pointermove), pairing them with a single `doc.atomic` on
    // pointerup. Pressing undo after a gesture must revert the WHOLE
    // gesture to pre-drag state, never individual intermediate ticks.
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;

    const { manager } = doc.undo;
    const stackBefore = manager.undoStack.length;

    // 10 "pointermove ticks" — each mutates the graph via ephemeralLive.
    for (let i = 0; i < 10; i++) {
      doc.ephemeralLive(() => {
        if (i === 0) page.sceneGraph.addNode(rect('n1'));
        page.sceneGraph.updateComponent('n1', 'transform', { x: i * 10 });
      });
    }

    expect(manager.undoStack.length).toBe(stackBefore);

    // Pointerup: labeled commit — this one DOES land in the stack.
    await doc.atomic('Move', () => {
      page.sceneGraph.updateComponent('n1', 'transform', { x: 100 });
    });

    expect(manager.undoStack.length).toBe(stackBefore + 1);
    await doc.destroy();
  });

  it('peekUndoLabel returns label of top stack item', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    await doc.atomic('First', () => page.sceneGraph.addNode(rect('n1')));
    await doc.atomic('Second', () => page.sceneGraph.addNode(rect('n2')));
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
    await doc.atomic('a', () => {
      page.sceneGraph.addNode(rect('n1'));
    });
    expect(doc.undo.undoStackLength).toBe(1);
    await doc.atomic('b', () => {
      page.sceneGraph.addNode(rect('n2'));
    });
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
    await doc.atomic('a', () => {
      page.sceneGraph.addNode(rect('n1'));
    });
    await doc.atomic('b', () => {
      page.sceneGraph.addNode(rect('n2'));
    });
    await doc.atomic('c', () => {
      page.sceneGraph.addNode(rect('n3'));
    });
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

  it('clear drops both undo and redo history', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'undo-clear-all' });
    const page = doc.getPages()[0]!;
    await doc.atomic('a', () => {
      page.sceneGraph.addNode(rect('n1'));
    });
    await doc.atomic('b', () => {
      page.sceneGraph.addNode(rect('n2'));
    });
    doc.undo.undo();
    expect(doc.undo.canUndo()).toBe(true);
    expect(doc.undo.canRedo()).toBe(true);

    doc.undo.clear();

    expect(doc.undo.canUndo()).toBe(false);
    expect(doc.undo.canRedo()).toBe(false);
    await doc.destroy();
  });
});
