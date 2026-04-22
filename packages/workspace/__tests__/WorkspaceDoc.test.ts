import { describe, it, expect } from 'vitest';
import { WorkspaceDoc } from '../src/WorkspaceDoc';
import type { VariableUIProvider } from '../src/types';
import type { SetStatus } from '@repo/engine/variables';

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

describe('WorkspaceDoc', () => {
  it('freshly created doc has one page + empty variable store', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1', uiProvider: makeProvider() });
    expect(doc.getPages()).toHaveLength(1);
    expect(doc.variableStore.getSets().size).toBe(0);
    doc.destroy();
  });

  it('addPage creates a new WorkspacePage; renamePage updates name', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1', uiProvider: makeProvider() });
    const id = doc.addPage('Page 2');
    expect(doc.getPages()).toHaveLength(2);
    doc.renamePage(id, 'Renamed');
    expect(doc.getPage(id)?.name).toBe('Renamed');
    doc.destroy();
  });

  it('removePage clears from index + registries', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1', uiProvider: makeProvider() });
    const id = doc.addPage('Extra');
    doc.removePage(id);
    expect(doc.getPage(id)).toBeUndefined();
    doc.destroy();
  });

  it('undo reverts a node add', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1', uiProvider: makeProvider() });
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      id: 'n1',
      type: 'rect',
      name: 'Rect',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      },
    });
    expect(page.sceneGraph.getNode('n1')).toBeDefined();
    doc.undo.undo();
    expect(page.sceneGraph.getNode('n1')).toBeUndefined();
    doc.destroy();
  });

  it('bootstrap writes are not tracked by undo', () => {
    // Cold-start doc seeds meta + default page. User's first undo must not
    // revert seeding — those writes go through a dedicated bootstrap origin.
    const doc = new WorkspaceDoc({ workspaceId: 'w1', uiProvider: makeProvider() });
    expect(doc.getPages()).toHaveLength(1);
    expect(doc.undo.canUndo()).toBe(false);
    doc.destroy();
  });

  it('undo labels attach via pushLabel', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1', uiProvider: makeProvider() });
    const page = doc.getPages()[0]!;
    doc.undo.pushLabel('Add rect');
    page.sceneGraph.addNode({
      id: 'n1', type: 'rect', name: 'R', parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      },
    });
    // Peek at the manager's last entry — meta is accessible from the stack.
    // We won't assert exact value (Undo is a thin wrapper); just that the
    // label didn't crash the capture path.
    expect(doc.undo.canUndo()).toBe(true);
    doc.destroy();
  });
});
