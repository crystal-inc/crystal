import { describe, it, expect } from 'vitest';
import { createTestNode,
  createStandaloneSceneGraph } from '@repo/engine/testing';
import { computeInitialCollapsedIds } from '@/features/editor/ui/layers/hooks/useLayerCollapse';

describe('computeInitialCollapsedIds', () => {
  it('collapses every node that has children, leaving roots and leaves out', () => {
    const g = createStandaloneSceneGraph();
    const root = createTestNode('frame');
    g.addNode(root, null);
    const childFrame = createTestNode('frame');
    g.addNode(childFrame, root.id);
    const leaf = createTestNode('rect');
    g.addNode(leaf, childFrame.id);

    const collapsed = computeInitialCollapsedIds(g.getAllNodes());

    // root and childFrame are parents → collapsed; leaf has no children → not.
    expect(collapsed).toEqual(new Set([root.id, childFrame.id]));
  });

  it('returns an empty set for a flat scene', () => {
    const g = createStandaloneSceneGraph();
    const a = createTestNode('rect');
    const b = createTestNode('rect');
    g.addNode(a, null);
    g.addNode(b, null);

    expect(computeInitialCollapsedIds(g.getAllNodes())).toEqual(new Set());
  });
});
