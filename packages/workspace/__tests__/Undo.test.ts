import { describe, it, expect } from 'vitest';
import { WorkspaceDoc } from '../src/WorkspaceDoc';
import { UNDO_STACK_LIMIT } from '../src/Undo';
import type { VariableUIProvider } from '../src/types';
import type { SetStatus } from '@repo/engine/variables';
import type { BaseNode } from '@repo/engine/nodes';

function makeProvider(): VariableUIProvider {
  const active = new Map<string, string>();
  const statuses = new Map<string, SetStatus>();
  const listeners = new Set<() => void>();
  return {
    getActiveModes: () => active,
    setActiveMode(cid, mid) {
      if (mid === null) active.delete(cid);
      else active.set(cid, mid);
      listeners.forEach((l) => l());
    },
    clearAllActiveModes() {
      active.clear();
      listeners.forEach((l) => l());
    },
    setSetStatuses(next) {
      statuses.clear();
      next.forEach((v, k) => statuses.set(k, v));
    },
    getSetStatus: (id) => statuses.get(id) ?? 'enabled',
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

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
  it('stack cap trims the oldest entries at UNDO_STACK_LIMIT', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1', uiProvider: makeProvider() });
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
    doc.destroy();
  });

  it('labeledTransact forces a step boundary so mutations don\'t coalesce', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1', uiProvider: makeProvider() });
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
    doc.destroy();
  });

  it('addToScope covers newly-created pages so node adds there are undoable', () => {
    // `bootstrapPage` wires `undo.addToScope(page.yNodes)` when a page is
    // added at runtime (via `reconcilePages`). Without it, the UndoManager
    // wouldn't track node mutations on pages created after construction.
    const doc = new WorkspaceDoc({ workspaceId: 'w1', uiProvider: makeProvider() });
    const newPageId = doc.addPage('Extra');
    const page = doc.getPage(newPageId)!;
    doc.labeledTransact('add-node-on-new-page', () => {
      page.sceneGraph.addNode(rect('n1'));
    });
    expect(page.sceneGraph.getNode('n1')).toBeDefined();

    doc.undo.undo();
    expect(page.sceneGraph.getNode('n1')).toBeUndefined();
    doc.destroy();
  });

  it('peekUndoLabel returns label of top stack item', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1', uiProvider: makeProvider() });
    const page = doc.getPages()[0]!;
    doc.labeledTransact('First', () => page.sceneGraph.addNode(rect('n1')));
    doc.labeledTransact('Second', () => page.sceneGraph.addNode(rect('n2')));
    expect(doc.undo.peekUndoLabel()).toBe('Second');
    doc.undo.undo();
    expect(doc.undo.peekUndoLabel()).toBe('First');
    expect(doc.undo.peekRedoLabel()).toBe('Second');
    doc.destroy();
  });
});
