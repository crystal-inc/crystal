import { describe, it, expect } from 'vitest';
import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import { nodeSceneTarget, sceneTargetKey } from '@repo/engine/scene';
import { computeInitialCollapsedKeys } from '@/features/editor/ui/layers/hooks/useLayerCollapse';

describe('computeInitialCollapsedKeys', () => {
  it('collapses every node that has children, leaving roots and leaves out', () => {
    const g = createStandaloneSceneGraph();
    const root = createTestNode('frame');
    g.addNode(root, null);
    const childFrame = createTestNode('frame');
    g.addNode(childFrame, root.id);
    const leaf = createTestNode('rect');
    g.addNode(leaf, childFrame.id);

    const collapsed = computeInitialCollapsedKeys(g.getAllNodes());

    // root and childFrame are parents → collapsed; leaf has no children → not.
    expect(collapsed).toEqual(
      new Set([
        sceneTargetKey(nodeSceneTarget(root.id)),
        sceneTargetKey(nodeSceneTarget(childFrame.id)),
      ]),
    );
  });

  it('returns an empty set for a flat scene', () => {
    const g = createStandaloneSceneGraph();
    const a = createTestNode('rect');
    const b = createTestNode('rect');
    g.addNode(a, null);
    g.addNode(b, null);

    expect(computeInitialCollapsedKeys(g.getAllNodes())).toEqual(new Set());
  });
});
