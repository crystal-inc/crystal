import { describe, it, expect } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '../src/WorkspaceDoc';

function makeRect(id: string, parentId: string | null = null, name = 'Rect'): BaseNode {
  return {
    id,
    type: 'rect',
    name,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

function makeFrame(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'frame',
    name: 'Frame',
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { childrenIds: [], clipContent: true },
    },
  };
}

describe('WorkspaceDoc', () => {
  it('freshly created doc has one page + empty variable store', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1' });
    expect(doc.getPages()).toHaveLength(1);
    expect(doc.variableStore.getSets().size).toBe(0);
    doc.destroy();
  });

  it('addPage creates a new WorkspacePage; renamePage updates name', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1' });
    const id = doc.addPage('Page 2');
    expect(doc.getPages()).toHaveLength(2);
    doc.renamePage(id, 'Renamed');
    expect(doc.getPage(id)?.name).toBe('Renamed');
    doc.destroy();
  });

  it('removePage clears from index + registries', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1' });
    const id = doc.addPage('Extra');
    doc.removePage(id);
    expect(doc.getPage(id)).toBeUndefined();
    doc.destroy();
  });

  it('undo reverts a node add', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1' });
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
    const doc = new WorkspaceDoc({ workspaceId: 'w1' });
    expect(doc.getPages()).toHaveLength(1);
    expect(doc.undo.canUndo()).toBe(false);
    doc.destroy();
  });

  it('labeledTransact attaches a label to the next undo entry', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    doc.labeledTransact('Add rect', () => {
      page.sceneGraph.addNode({
        id: 'n1', type: 'rect', name: 'R', parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        },
      });
    });
    expect(doc.undo.canUndo()).toBe(true);
    expect(doc.undo.peekUndoLabel()).toBe('Add rect');
    doc.destroy();
  });

  it('reorderPages changes the order returned by getPages', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1' });
    const firstId = doc.getPages()[0]!.id;
    const secondId = doc.addPage('Second');
    const thirdId = doc.addPage('Third');
    expect(doc.getPages().map((p) => p.id)).toEqual([firstId, secondId, thirdId]);
    doc.reorderPages([thirdId, firstId, secondId]);
    expect(doc.getPages().map((p) => p.id)).toEqual([thirdId, firstId, secondId]);
    doc.destroy();
  });

  it('duplicatePage produces a new id, preserves node count, fresh node ids, preserves hierarchy', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    // frame -> [childA, childB]
    page.sceneGraph.addNode(makeFrame('frame1'));
    page.sceneGraph.addNode(makeRect('childA', 'frame1', 'A'), 'frame1');
    page.sceneGraph.addNode(makeRect('childB', 'frame1', 'B'), 'frame1');
    const originalIds = [...page.sceneGraph.getAllNodes().keys()].sort();

    const newId = doc.duplicatePage(page.id);
    expect(newId).not.toBe(page.id);

    const newPage = doc.getPage(newId)!;
    expect(newPage).toBeDefined();
    const newIds = [...newPage.sceneGraph.getAllNodes().keys()].sort();

    // Same number of nodes.
    expect(newIds.length).toBe(originalIds.length);
    // All fresh ids — zero overlap with source.
    for (const id of newIds) {
      expect(originalIds).not.toContain(id);
    }

    // Hierarchy preserved: exactly one root frame with two children.
    const rootIds = newPage.sceneGraph.getRootIds();
    expect(rootIds).toHaveLength(1);
    const rootFrame = newPage.sceneGraph.getNode(rootIds[0]!);
    expect(rootFrame?.type).toBe('frame');
    const childIds = newPage.sceneGraph.getChildIds(rootIds[0]!);
    expect(childIds).toHaveLength(2);
    const childNames = childIds.map((id) => newPage.sceneGraph.getNode(id)?.name).sort();
    expect(childNames).toEqual(['A', 'B']);

    doc.destroy();
  });

  it('canvas background: defaults + setCanvasBackground + subscribe + undo', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1' });
    expect(doc.getCanvasBackground()).toEqual({ pattern: 'dots', color: '#f6f7f8' });

    let notified = 0;
    const unsub = doc.subscribeCanvasBackground(() => { notified++; });

    doc.labeledTransact('Canvas background', () => {
      doc.setCanvasBackground({ pattern: 'plain', color: '#000000' });
    });
    expect(doc.getCanvasBackground()).toEqual({ pattern: 'plain', color: '#000000' });
    expect(notified).toBeGreaterThan(0);

    doc.undo.undo();
    expect(doc.getCanvasBackground()).toEqual({ pattern: 'dots', color: '#f6f7f8' });

    unsub();
    doc.destroy();
  });

  it('labeledTransact forces a coalesce boundary between calls', () => {
    const doc = new WorkspaceDoc({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    doc.labeledTransact('first', () => {
      page.sceneGraph.addNode({
        id: 'a', type: 'rect', name: 'R', parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        },
      });
    });
    doc.labeledTransact('second', () => {
      page.sceneGraph.addNode({
        id: 'b', type: 'rect', name: 'R', parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        },
      });
    });
    doc.undo.undo();
    expect(page.sceneGraph.getNode('b')).toBeUndefined();
    expect(page.sceneGraph.getNode('a')).toBeDefined();
    doc.undo.undo();
    expect(page.sceneGraph.getNode('a')).toBeUndefined();
    doc.destroy();
  });
});
