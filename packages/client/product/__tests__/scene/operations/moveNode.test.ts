import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { mapAffinePoint, nodeWorldAffine } from '@repo/engine/geometry';
import { moveNodePreservingWorldPosition } from '@repo/engine/operations';

/**
 * Driven against a REAL scene graph.
 *
 * This suite used to `vi.mock('@repo/engine/geometry')` and hand back canned
 * world positions and parent offsets. That could only ever restate the formula
 * the implementation happened to use — `world - parentOffset` — so it passed
 * for a rotated ancestor, where that formula measures the offset along the
 * WRONG axes and teleports the node. A test that stubs out the geometry cannot
 * check the geometry.
 */

/** The node's box centre in world space, from the composed ancestor chain. */
function worldCentre(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
): { x: number; y: number } {
  const { width, height } = graph.getNode(id)!.components.transform;
  return mapAffinePoint(nodeWorldAffine(graph, id), {
    x: width / 2,
    y: height / 2,
  });
}

describe('moveNodePreservingWorldPosition', () => {
  it('moves the node to the new parent and rewrites its local position', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 100, y: 100, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    const rect = createNode('rect', {
      transform: { x: 200, y: 150, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(rect);

    moveNodePreservingWorldPosition(graph, rect.id, frame.id);

    const moved = graph.getNode(rect.id)!;
    expect(moved.parentId).toBe(frame.id);
    // world (200,150) inside a parent at (100,100) → local (100,50)
    expect(moved.components.transform.x).toBe(100);
    expect(moved.components.transform.y).toBe(50);
  });

  it('moves the node to the root, where local space IS world space', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 100, y: 100, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    const rect = createNode('rect', {
      transform: { x: 100, y: 50, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(rect, frame.id);

    moveNodePreservingWorldPosition(graph, rect.id, null);

    const moved = graph.getNode(rect.id)!;
    expect(moved.parentId).toBeNull();
    expect(moved.components.transform.x).toBe(200);
    expect(moved.components.transform.y).toBe(150);
  });

  it('honours an explicit sibling index', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    const existing = ['a', 'b', 'c'].map(() => {
      const node = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      graph.addNode(node, frame.id);
      return node.id;
    });
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(rect);

    moveNodePreservingWorldPosition(graph, rect.id, frame.id, 1);

    expect(graph.getChildIds(frame.id)).toEqual([
      existing[0],
      rect.id,
      existing[1],
      existing[2],
    ]);
  });

  it('does nothing for a non-existent node', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    const before = graph.getVersion();

    moveNodePreservingWorldPosition(graph, 'nonexistent', frame.id);

    expect(graph.getVersion()).toBe(before);
  });

  it('keeps the node where it is drawn when the new parent is rotated', () => {
    // The regression the mocked version could not see: the local position has
    // to be resolved along the new parent's axes. Subtracting world positions
    // instead leaves the node a whole rotated offset away from where it was.
    const graph = createStandaloneSceneGraph();
    const rotated = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 90 },
    });
    graph.addNode(rotated);
    const target = createNode('frame', {
      transform: { x: 50, y: 50, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(target, rotated.id);
    const rect = createNode('rect', {
      transform: { x: 300, y: 50, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(rect);

    const before = worldCentre(graph, rect.id);

    moveNodePreservingWorldPosition(graph, rect.id, target.id);

    expect(graph.getNode(rect.id)!.parentId).toBe(target.id);
    const after = worldCentre(graph, rect.id);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });
});
