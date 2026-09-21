import { describe, it, expect } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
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
  it('inserts a parents-first node array into the scene — every node lands', () => {
    const scene = createStandaloneSceneGraph();
    const nodes = [makeFrame('f1'), makeRect('r1', 'f1'), makeRect('r2', 'f1')];

    insertNodeForest(scene, nodes);

    expect(scene.getNode('f1')).toBeDefined();
    expect(scene.getNode('r1')?.parentId).toBe('f1');
    expect(scene.getNode('r2')?.parentId).toBe('f1');
    expect(scene.getChildIds('f1')).toEqual(['r1', 'r2']);
  });

  it('re-homes root nodes under the supplied parentId', () => {
    const scene = createStandaloneSceneGraph();
    scene.addNode(makeFrame('host'));

    // Root node has null parentId; the helper should parent it under `host`.
    insertNodeForest(scene, [makeRect('child')], 'host');

    expect(scene.getNode('child')?.parentId).toBe('host');
  });

  it('inserts the whole forest in a single batch (one version bump)', () => {
    const scene = createStandaloneSceneGraph();
    const before = scene.getVersion();
    insertNodeForest(scene, [makeFrame('f1'), makeRect('r1', 'f1'), makeRect('r2', 'f1')]);
    expect(scene.getVersion()).toBe(before + 1);
  });

  it('removes degenerate leaves without deleting a degenerate container subtree', () => {
    const scene = createStandaloneSceneGraph();
    const container = makeFrame('container');
    container.components.transform.width = 0;
    const child = makeRect('child', container.id);
    const emptyLeaf = makeRect('empty-leaf');
    emptyLeaf.components.transform.height = 0;

    insertNodeForest(scene, [container, child, emptyLeaf]);

    expect(scene.getNode(container.id)).toBeDefined();
    expect(scene.getNode(child.id)?.parentId).toBe(container.id);
    expect(scene.getNode(emptyLeaf.id)).toBeUndefined();
  });
});
