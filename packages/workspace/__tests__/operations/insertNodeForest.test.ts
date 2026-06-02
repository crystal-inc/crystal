import { describe, it, expect } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../../src/testing';
import { insertNodeForest } from '../../src/operations/insertNodeForest';

function makeFrame(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'frame',
    name: 'Frame',
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: false },
    },
  };
}

function makeRect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId,
    components: {
      transform: { x: 10, y: 10, width: 100, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

describe('insertNodeForest', () => {
  it('inserts a parents-first node array — every node lands in the page', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'forest-1' });
    const page = doc.getPages()[0]!;
    const nodes = [makeFrame('f1'), makeRect('r1', 'f1'), makeRect('r2', 'f1')];

    await insertNodeForest(doc, page.id, nodes, { label: 'Insert forest' });

    expect(page.sceneGraph.getNode('f1')).toBeDefined();
    expect(page.sceneGraph.getNode('r1')?.parentId).toBe('f1');
    expect(page.sceneGraph.getNode('r2')?.parentId).toBe('f1');
    expect(page.sceneGraph.getChildIds('f1')).toEqual(['r1', 'r2']);
    await doc.destroy();
  });

  it('re-homes root nodes under opts.parentId when supplied', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'forest-2' });
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode(makeFrame('host'));

    // Root node has null parentId; the helper should parent it under `host`.
    await insertNodeForest(doc, page.id, [makeRect('child')], {
      label: 'Insert forest',
      parentId: 'host',
    });

    expect(page.sceneGraph.getNode('child')?.parentId).toBe('host');
    await doc.destroy();
  });

  it('collapses the whole insert into ONE undo entry', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'forest-3' });
    const page = doc.getPages()[0]!;
    const nodes = [makeFrame('f1'), makeRect('r1', 'f1'), makeRect('r2', 'f1')];

    await insertNodeForest(doc, page.id, nodes, { label: 'Insert forest' });
    expect(doc.undo.peekUndoLabel()).toBe('Insert forest');

    // A single undo reverts every inserted node.
    doc.undo.undo();
    expect(page.sceneGraph.getNode('f1')).toBeUndefined();
    expect(page.sceneGraph.getNode('r1')).toBeUndefined();
    expect(page.sceneGraph.getNode('r2')).toBeUndefined();
    await doc.destroy();
  });

  it('throws when the page is missing', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'forest-4' });
    await expect(
      insertNodeForest(doc, 'no-such-page', [makeRect('r1')], { label: 'Insert forest' }),
    ).rejects.toThrow(/no-such-page/);
    await doc.destroy();
  });
});
