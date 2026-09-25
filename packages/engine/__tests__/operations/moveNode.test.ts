import { describe, expect, it } from 'vitest';
import { canonicalLinearSegment, getWorldTransform } from '../../src/geometry';
import { createNode } from '../../src/nodes/factory';
import { moveNodePreservingWorldPosition } from '../../src/operations/moveNode';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  expectSamePoint,
  PIXEL_SNAP_TOLERANCE,
  worldCentre,
} from './_worldPlacement';

describe('moveNodePreservingWorldPosition — under a rotated ancestor', () => {
  // "Preserving the world position" means the node's CENTRE does not move. A
  // new parent that rotates it necessarily changes its orientation — the node
  // turns in place — but it must not travel. Subtracting the new parent's world
  // origin from the node's world position measures along WORLD axes while the
  // stored value is read along the PARENT's, so the node lands somewhere else
  // entirely.
  it('keeps the node centred where it was when the new parent is rotated', () => {
    const graph = createStandaloneSceneGraph();
    const rotated = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 90 },
    });
    graph.addNode(rotated);
    const target = createNode('frame', {
      transform: { x: 50, y: 50, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(target, rotated.id);

    const node = createNode('rect', {
      transform: { x: 300, y: 50, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    const before = worldCentre(graph, node.id);
    expectSamePoint(before, { x: 350, y: 100 });

    moveNodePreservingWorldPosition(graph, node.id, target.id);

    expect(graph.getNode(node.id)!.parentId).toBe(target.id);
    expectSamePoint(worldCentre(graph, node.id), before);
  });

  it('round-trips a node out of a rotated parent and back', () => {
    const graph = createStandaloneSceneGraph();
    const rotated = createNode('frame', {
      transform: { x: 20, y: 30, width: 400, height: 400, rotation: 35 },
    });
    graph.addNode(rotated);
    const node = createNode('rect', {
      transform: { x: 40, y: 60, width: 80, height: 50, rotation: 0 },
    });
    graph.addNode(node, rotated.id);

    const before = worldCentre(graph, node.id);
    const localBefore = { ...graph.getNode(node.id)!.components.transform };

    // Lifting to the root needs a fractional local position, which the graph
    // snaps to whole units — so the hop out is exact only to that snap.
    moveNodePreservingWorldPosition(graph, node.id, null);
    expectSamePoint(worldCentre(graph, node.id), before, PIXEL_SNAP_TOLERANCE);

    // Coming back lands on whole units again, so the round trip closes exactly
    // — both the position on screen and the stored numbers.
    moveNodePreservingWorldPosition(graph, node.id, rotated.id);
    expectSamePoint(worldCentre(graph, node.id), before);

    const localAfter = graph.getNode(node.id)!.components.transform;
    expect(localAfter.x).toBe(localBefore.x);
    expect(localAfter.y).toBe(localBefore.y);
  });
});

describe('moveNodePreservingWorldPosition', () => {
  it.each([
    ['horizontal', 'vertical'],
    ['vertical', 'horizontal'],
  ] as const)(
    'preserves physical sizing, bounds, and authored transform when moving from %s to %s current Flex',
    (sourceDirection, targetDirection) => {
      const graph = createStandaloneSceneGraph();
      const currentFlex = (direction: 'horizontal' | 'vertical') => ({
        mode: 'flex' as const,
        direction,
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
        alignment: { horizontal: 'start' as const, vertical: 'start' as const },
        distribution: { mode: 'packed' as const, gap: 0 },
        wrap: false,
        counterAxis: { mode: 'auto' as const },
        stacking: 'last-on-top' as const,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        strokesIncludedInLayout: true,
      });
      const source = createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        children: {
          clipContent: false,
          flexLayout: currentFlex(sourceDirection),
        },
      });
      const target = createNode('frame', {
        transform: { x: 300, y: 0, width: 200, height: 200, rotation: 0 },
        children: {
          clipContent: false,
          flexLayout: currentFlex(targetDirection),
        },
      });
      graph.addNode(source);
      graph.addNode(target);
      const child = createNode('rect', {
        transform: {
          x: 20,
          y: 30,
          width: 20,
          height: 60,
          rotation: 45,
          skew: 12,
          flipHorizontal: true,
        },
        layoutChild: {
          sizing: { horizontal: 'fill', vertical: 'hug' },
          participation: 'flow',
          bounds: {
            horizontal: { min: 10, max: 90 },
            vertical: { min: 25, max: 120 },
          },
        },
      });
      graph.addNode(child, source.id);
      const before = graph.getNode(child.id)!;

      moveNodePreservingWorldPosition(graph, child.id, target.id);

      const after = graph.getNode(child.id)!;
      expect(after.parentId).toBe(target.id);
      expect(after.components.transform).toMatchObject({
        width: before.components.transform.width,
        height: before.components.transform.height,
        rotation: 45,
        skew: 12,
        flipHorizontal: true,
      });
      expect(after.components.layoutChild).toEqual({
        sizing: { horizontal: 'fill', vertical: 'hug' },
        participation: 'flow',
        bounds: {
          horizontal: { min: 10, max: 90 },
          vertical: { min: 25, max: 120 },
        },
      });
    },
  );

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
    expect(moved.components.transform.rotation).toBe(
      geometry.transform.rotation,
    );
    expect(moved.components.points).toEqual({ points: geometry.points });
  });
});
