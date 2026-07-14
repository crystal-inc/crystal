import { createNode } from '@repo/engine';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { describe, expect, it } from 'vitest';

import { getSceneExportBounds } from '../../src/render-core/sceneExportBounds';

describe('getSceneExportBounds', () => {
  it('uses the root visual AABB for contentsOnly and the subtree visual union otherwise', () => {
    const graph = createStandaloneSceneGraph();
    const root = {
      ...createNode('frame', { transform: { x: 10, y: -5, width: 5, height: 5 } }),
      id: 'root',
    };
    const child = {
      ...createNode('rect', { transform: { x: 8, y: 3, width: 4, height: 4 } }),
      id: 'child',
    };
    graph.addNode(root, null);
    graph.addNode(child, root.id);

    expect(getSceneExportBounds(graph, root.id, true)).toEqual({
      x: 10,
      y: -5,
      width: 5,
      height: 5,
    });
    expect(getSceneExportBounds(graph, root.id, false)).toEqual({
      x: 10,
      y: -5,
      width: 12,
      height: 7,
    });

    graph.destroy();
  });
});
