import { describe, it, expect, vi } from 'vitest';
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
  it("keeps a tracked editor binding out of a long action's entry", async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'undo-long-action-typing',
    });
    const page = doc.getPages()[0]!;
    // Like the ProseMirror binding's plugin key: tracked, no label.
    const typing = { key: 'y-sync$' };
    doc.undo.addTrackedOrigin(typing);
    let clock = Date.now();
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const before = doc.undo.undoStackLength;
      await doc.atomic('Long action', async () => {
        clock += 2_000;
        await Promise.resolve();
        page.sceneGraph.addNode(rect('a'));
        clock += 2_000;
        await Promise.resolve();
        doc.ydoc.transact(() => page.sceneGraph.addNode(rect('t')), typing);
        clock += 2_000;
        await Promise.resolve();
        page.sceneGraph.addNode(rect('b'));
      });
      expect(doc.undo.undoStackLength - before).toBe(2);
      await doc.undo.undoAsync();
      expect(page.sceneGraph.getNode('t')).toBeUndefined();
      expect(page.sceneGraph.getNode('a')).toBeDefined();
      await doc.undo.undoAsync();
      expect(page.sceneGraph.getNode('a')).toBeUndefined();
      expect(page.sceneGraph.getNode('b')).toBeUndefined();
    } finally {
      now.mockRestore();
      await doc.destroy();
    }
  });

  it('rolls a failed long action back without taking typing written meanwhile', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'undo-long-action-rollback-typing',
    });
    const page = doc.getPages()[0]!;
    const typing = { key: 'y-sync$' };
    doc.undo.addTrackedOrigin(typing);
    let clock = Date.now();
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const before = doc.undo.undoStackLength;
      await expect(
        doc.atomic('Long action', async () => {
          page.sceneGraph.addNode(rect('a'));
          clock += 100;
          await Promise.resolve();
          doc.ydoc.transact(() => page.sceneGraph.addNode(rect('t')), typing);
          clock += 100;
          await Promise.resolve();
          page.sceneGraph.addNode(rect('b'));
          throw new Error('cancelled');
        }),
      ).rejects.toThrow();
      expect(page.sceneGraph.getNode('a')).toBeUndefined();
      expect(page.sceneGraph.getNode('b')).toBeUndefined();
      expect(page.sceneGraph.getNode('t')).toBeDefined();
      expect(doc.undo.undoStackLength - before).toBe(1);
      await doc.undo.undoAsync();
      expect(page.sceneGraph.getNode('t')).toBeUndefined();
    } finally {
      now.mockRestore();
      await doc.destroy();
    }
  });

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

    // One transaction per history action (the removed node has no plugin
    // data, so its removal hook writes nothing). Every transaction inside the
    // call carries the exact action; no value leaks before or after it.
    expect(observed).toEqual(['undo', 'redo']);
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
    expect(doc.undo.undoEntries().length).toBe(UNDO_STACK_LIMIT);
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

    const stackBefore = doc.undo.undoStackLength;

    // 10 "pointermove ticks" — each mutates the graph via ephemeralLive.
    for (let i = 0; i < 10; i++) {
      doc.ephemeralLive(() => {
        if (i === 0) page.sceneGraph.addNode(rect('n1'));
        page.sceneGraph.updateComponent('n1', 'transform', { x: i * 10 });
      });
    }

    expect(doc.undo.undoStackLength).toBe(stackBefore);

    // Pointerup: labeled commit — this one DOES land in the stack.
    await doc.atomic('Move', () => {
      page.sceneGraph.updateComponent('n1', 'transform', { x: 100 });
    });

    expect(doc.undo.undoStackLength).toBe(stackBefore + 1);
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

  describe('origin-addressed history', () => {
    /** A labelled origin a caller registers itself — the shape an agent run writes under. */
    function runOrigin(runId: string) {
      return { kind: 'agent' as const, runId, label: `Agent ${runId}` };
    }
    const ofRun = (runId: string) => (origin: unknown) =>
      typeof origin === 'object' &&
      origin !== null &&
      (origin as { runId?: unknown }).runId === runId;

    it('peekUndoOrigin names the labelled origin of the top entry, across undo and redo', async () => {
      const doc = await WorkspaceTesting.open({ workspaceId: 'undo-origin' });
      const page = doc.getPages()[0]!;
      const origin = runOrigin('r1');
      doc.undo.addTrackedOrigin(origin);
      expect(doc.undo.peekUndoOrigin()).toBeUndefined();

      doc.ydoc.transact(() => page.sceneGraph.addNode(rect('n1')), origin);
      doc.undo.stopCapturing();
      expect(doc.undo.peekUndoOrigin()).toBe(origin);

      doc.undo.undo();
      doc.undo.redo();
      expect(doc.undo.peekUndoOrigin()).toBe(origin);
      await doc.destroy();
    });

    it('countUndoEntries counts the undo stack by origin', async () => {
      const doc = await WorkspaceTesting.open({ workspaceId: 'undo-count' });
      const page = doc.getPages()[0]!;
      const origin = runOrigin('r1');
      doc.undo.addTrackedOrigin(origin);
      doc.ydoc.transact(() => page.sceneGraph.addNode(rect('n1')), origin);
      doc.undo.stopCapturing();
      await doc.atomic('User', () => page.sceneGraph.addNode(rect('n2')));
      doc.ydoc.transact(() => page.sceneGraph.addNode(rect('n3')), origin);
      doc.undo.stopCapturing();

      expect(doc.undo.countUndoEntries(ofRun('r1'))).toBe(2);
      expect(doc.undo.countUndoEntries(ofRun('r2'))).toBe(0);
      await doc.destroy();
    });

    it('undoWhile undoes matching top entries and stops at the first other one', async () => {
      const doc = await WorkspaceTesting.open({ workspaceId: 'undo-while' });
      const page = doc.getPages()[0]!;
      const origin = runOrigin('r1');
      doc.undo.addTrackedOrigin(origin);
      doc.ydoc.transact(() => page.sceneGraph.addNode(rect('n1')), origin);
      doc.undo.stopCapturing();
      await doc.atomic('User', () => page.sceneGraph.addNode(rect('n2')));
      for (const id of ['n3', 'n4']) {
        doc.ydoc.transact(() => page.sceneGraph.addNode(rect(id)), origin);
        doc.undo.stopCapturing();
      }

      await expect(doc.undo.undoWhile(ofRun('r1'))).resolves.toBe(2);
      expect(page.sceneGraph.getNode('n4')).toBeUndefined();
      expect(page.sceneGraph.getNode('n3')).toBeUndefined();
      expect(page.sceneGraph.getNode('n2')).toBeDefined();
      expect(doc.undo.peekUndoLabel()).toBe('User');
      await doc.destroy();
    });

    it('undoWhile queued behind an atomic reads the top only once that atomic lands', async () => {
      const doc = await WorkspaceTesting.open({ workspaceId: 'undo-while-q' });
      const page = doc.getPages()[0]!;
      const origin = runOrigin('r1');
      doc.undo.addTrackedOrigin(origin);
      doc.ydoc.transact(() => page.sceneGraph.addNode(rect('n1')), origin);
      doc.undo.stopCapturing();

      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const user = doc.atomic('User', async () => {
        await gate;
        page.sceneGraph.addNode(rect('n2'));
      });
      const undone = doc.undo.undoWhile(ofRun('r1'));
      release();
      await user;

      // The user's entry landed first, so it is on top and nothing is undone.
      await expect(undone).resolves.toBe(0);
      expect(page.sceneGraph.getNode('n1')).toBeDefined();
      expect(page.sceneGraph.getNode('n2')).toBeDefined();
      await doc.destroy();
    });
  });
});
