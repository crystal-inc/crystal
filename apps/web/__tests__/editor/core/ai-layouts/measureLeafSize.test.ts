import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { makeLeafIntrinsic } from '@/features/editor/core/ai-layouts/measureLeafSize';

describe('makeLeafIntrinsic', () => {
  it("returns the node's transform size", () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 10, y: 20, width: 120, height: 80 } });
    graph.addNode(node);

    const intrinsic = makeLeafIntrinsic(graph);
    expect(intrinsic(node.id, 'fixed')).toEqual({ w: 120, h: 80 });
  });

  it('returns {w:0,h:0} for a missing node', () => {
    const graph = createStandaloneSceneGraph();
    const intrinsic = makeLeafIntrinsic(graph);
    expect(intrinsic('does-not-exist', 'hug')).toEqual({ w: 0, h: 0 });
  });
});
