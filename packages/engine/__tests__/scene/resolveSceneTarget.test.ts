import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { nodeWorldAffine } from '../../src/geometry';
import type { ComponentIndexReader } from '../../src/scene/ComponentIndexReader';
import { resolveSceneTarget } from '../../src/scene/resolveSceneTarget';
import { createStandaloneSceneGraph } from '../../src/testing';

const unusedIndex: ComponentIndexReader = {
  getComponentSet: () => {
    throw new Error('ordinary node resolution must not query components');
  },
  getVariant: () => {
    throw new Error('ordinary node resolution must not query components');
  },
  getVariantLayer: () => {
    throw new Error('ordinary node resolution must not query components');
  },
  getInstances: () => {
    throw new Error('ordinary node resolution must not query components');
  },
};

describe('resolveSceneTarget', () => {
  it('resolves an ordinary target directly from the active graph', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 1, y: 2, width: 30, height: 40, rotation: 0 },
    });
    graph.addNode(node);

    const resolved = resolveSceneTarget({
      pageId: 'page',
      graph,
      components: unusedIndex,
      target: { kind: 'node', nodeId: node.id },
    });

    expect(resolved).toEqual({
      target: { kind: 'node', nodeId: node.id },
      node: graph.getNode(node.id),
      sourceNode: graph.getNode(node.id),
      rootInstance: undefined,
      layerPath: [],
      parentTarget: null,
      worldAffine: nodeWorldAffine(graph, node.id),
      clipChain: [],
    });
  });

  it('returns undefined for a missing real node', () => {
    const graph = createStandaloneSceneGraph();
    expect(
      resolveSceneTarget({
        pageId: 'page',
        graph,
        components: unusedIndex,
        target: { kind: 'node', nodeId: 'missing' },
      }),
    ).toBeUndefined();
  });
});
