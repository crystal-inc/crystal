import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import {
  applyReversibleSiblingReparent,
  prepareReversibleSiblingReparent,
  revertReversibleSiblingReparent,
} from '../../src/operations/reparentSiblings';
import { createStandaloneSceneGraph } from '../../src/testing';

describe('reversible sibling reparent', () => {
  it('applies a generic target-parent plan and restores exact sibling state', () => {
    const graph = createStandaloneSceneGraph();
    const child = createNode('rect', {
      transform: { x: 120, y: 130, width: 20, height: 20, rotation: 0 },
    });
    const target = createNode('frame', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(child);
    graph.addNode(target);

    const reversible = prepareReversibleSiblingReparent(graph, {
      targetParentId: target.id,
      children: [{ id: child.id, localX: 20, localY: 30 }],
    });
    applyReversibleSiblingReparent(graph, reversible);
    expect(graph.getNode(child.id)?.parentId).toBe(target.id);
    expect(graph.getNode(child.id)?.components.transform).toMatchObject({
      x: 20,
      y: 30,
    });

    revertReversibleSiblingReparent(graph, reversible);
    expect(graph.getNode(child.id)?.parentId).toBeNull();
    expect(graph.getNode(child.id)?.components.transform).toMatchObject({
      x: 120,
      y: 130,
    });
  });
});
