import { describe, it, expect, vi } from 'vitest';
import { WorkspaceTesting } from '../src/testing';
import { AtomicContext } from '../src/atomic/AtomicContext';
import type { BaseNode } from '@repo/engine/nodes';

function rect(id: string): BaseNode {
  return {
    id, type: 'rect', name: 'R', parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

describe('AtomicContext', () => {
  it('open captures the current undoStackLength as baseline', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'ac-baseline' });
    const page = doc.getPages()[0]!;
    await doc.atomic('pre', () => { page.sceneGraph.addNode(rect('pre')); });
    expect(doc.undo.undoStackLength).toBe(1);

    const ctx = new AtomicContext('A', doc);
    ctx.open();
    expect(ctx.baselineUndoStackLen).toBe(1);
    ctx.commit();
    await doc.destroy();
  });

  it('commit leaves new stack item labeled with the atomic label', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'ac-commit' });
    const page = doc.getPages()[0]!;

    const ctx = new AtomicContext('AddRect', doc);
    ctx.open();
    // Simulate work — this would happen inside fn() under attachAtomic
    page.sceneGraph.addNode(rect('n1'));
    ctx.commit();

    expect(doc.undo.peekUndoLabel()).toBe('AddRect');
    await doc.destroy();
  });

  it('rollback reverts writes done since open and discards redo', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'ac-rollback' });
    const page = doc.getPages()[0]!;

    const ctx = new AtomicContext('Doomed', doc);
    ctx.open();
    page.sceneGraph.addNode(rect('n1'));
    page.sceneGraph.addNode(rect('n2'));
    expect(page.sceneGraph.getNode('n1')).toBeDefined();
    expect(page.sceneGraph.getNode('n2')).toBeDefined();

    ctx.rollback();

    expect(page.sceneGraph.getNode('n1')).toBeUndefined();
    expect(page.sceneGraph.getNode('n2')).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
    expect(doc.undo.canRedo()).toBe(false);
    await doc.destroy();
  });

  it('rollback when nothing was written is a no-op', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'ac-rollback-noop' });
    const ctx = new AtomicContext('Empty', doc);
    ctx.open();
    ctx.rollback();
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('keeps outbound updates buffered until every local commit cleanup succeeds', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'ac-commit-cleanup-buffer' });
    const page = doc.getPages()[0]!;
    const broadcaster = { send: vi.fn() };
    const beforeRollback = vi.fn();
    const originalRemove = doc.undo.removeTrackedOrigin.bind(doc.undo);
    let injected = false;
    const removeSpy = vi
      .spyOn(doc.undo, 'removeTrackedOrigin')
      .mockImplementation((origin) => {
        if (!injected) {
          injected = true;
          throw new Error('local cleanup failed');
        }
        originalRemove(origin);
      });
    const ctx = new AtomicContext(
      'Buffered failure',
      doc,
      broadcaster,
      undefined,
      beforeRollback,
    );

    try {
      ctx.open();
      page.sceneGraph.addNode(rect('buffered-partial'));
      expect(() => ctx.commit()).toThrow(/local cleanup failed/i);
      expect(broadcaster.send).not.toHaveBeenCalled();

      ctx.rollback();
      expect(beforeRollback).toHaveBeenCalledOnce();
      expect(broadcaster.send).not.toHaveBeenCalled();
      expect(page.sceneGraph.getNode('buffered-partial')).toBeUndefined();
    } finally {
      removeSpy.mockRestore();
      await doc.destroy();
    }
  });
});
