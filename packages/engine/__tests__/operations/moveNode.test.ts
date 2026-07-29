import { describe, expect, it } from 'vitest';
import { canonicalLinearSegment, getWorldTransform } from '../../src/geometry';
import { createNode } from '../../src/nodes/factory';
import { moveNodePreservingWorldPosition } from '../../src/operations/moveNode';
import { createStandaloneSceneGraph } from '../../src/testing';

describe('moveNodePreservingWorldPosition', () => {
  it('keeps an exact canonical line transform through a nested reparent', () => {
    const graph = createStandaloneSceneGraph();
    const sourceParent = createNode('frame', {
      transform: { x: 100, y: 40, width: 300, height: 200, rotation: 0 },
    });
    const targetParent = createNode('frame', {
      transform: { x: 400, y: 200, width: 300, height: 200, rotation: 0 },
    });
    const nestedTarget = createNode('frame', {
      transform: { x: 25, y: 35, width: 200, height: 100, rotation: 0 },
    });
    graph.addNode(sourceParent);
    graph.addNode(targetParent);
    graph.addNode(nestedTarget, targetParent.id);

    const geometry = canonicalLinearSegment(
      { x: 10.25, y: 20.75 },
      { x: 94.6, y: 63.45 },
    );
    const line = createNode('line', {
      transform: geometry.transform,
      points: { points: geometry.points },
    });
    graph.addNode(line, sourceParent.id);
    const worldBefore = getWorldTransform(graph, line.id);

    moveNodePreservingWorldPosition(graph, line.id, nestedTarget.id);

    const moved = graph.getNode(line.id)!;
    const worldAfter = getWorldTransform(graph, line.id);
    expect(moved.parentId).toBe(nestedTarget.id);
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 12);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 12);
    expect(worldAfter.rotation).toBe(worldBefore.rotation);
    expect(moved.components.transform.width).toBe(geometry.transform.width);
    expect(moved.components.transform.rotation).toBe(geometry.transform.rotation);
    expect(moved.components.points).toEqual({ points: geometry.points });
  });
});
