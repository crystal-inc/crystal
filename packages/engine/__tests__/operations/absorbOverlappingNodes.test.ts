import { describe, expect, it, vi } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import {
  absorbAfterPlacing,
  absorbOverlappingNodes,
  prepareSiblingAbsorption,
  prepareSiblingAbsorptions,
} from '../../src/operations/absorbOverlappingNodes';
import {
  applyPreparedSiblingReparent,
  applyReversibleSiblingReparent,
  prepareReversibleSiblingReparent,
  revertReversibleSiblingReparent,
} from '../../src/operations/reparentSiblings';
import { getWorldTransform } from '../../src/geometry';
import { getParentingConfig } from '../../src/nodes/typeConfig/accessors';
import { expectSamePoints, worldCorners } from './_worldPlacement';

describe('absorbOverlappingNodes: under a rotated ancestor', () => {
  // The absorbed sibling's stored position is measured along the ABSORBER's
  // axes. Taking `world(sibling) - world(absorber)` yields a WORLD-axis vector
  // instead, which under this 90° ancestor is the local delta turned a quarter
  // turn: (20,30) arrives as (50,20) and the node visibly jumps.
  const build = () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 90 },
    });
    graph.addNode(frame);
    const section = createNode('section', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(section, frame.id);
    const sibling = createNode('rect', {
      transform: { x: 120, y: 130, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(sibling, frame.id);
    return { graph, sectionId: section.id, siblingId: sibling.id };
  };

  it('plans the absorber-local translation and preserves the exact drawn corners', () => {
    const { graph, sectionId, siblingId } = build();

    const prepared = prepareSiblingAbsorption(graph, sectionId)!;
    expect(prepared).not.toBeNull();
    const child = prepared.children.find((c) => c.id === siblingId)!;

    // The section is unrotated INSIDE the frame, so the sibling's position
    // within it is just the difference of their frame-local positions.
    expect(child.localX).toBeCloseTo(20, 9);
    expect(child.localY).toBeCloseTo(30, 9);

    const before = worldCorners(graph, siblingId);

    absorbOverlappingNodes(graph, sectionId);

    expect(graph.getNode(siblingId)!.parentId).toBe(sectionId);
    expectSamePoints(worldCorners(graph, siblingId), before);
  });
});

describe('absorbOverlappingNodes', () => {
  it('absorbs an eligible inside sibling while leaving an outside sibling and a root-only slice', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    const inside = createNode('rect', {
      transform: { x: 50, y: 50, width: 20, height: 20, rotation: 0 },
    });
    const outside = createNode('rect', {
      transform: { x: 300, y: 300, width: 20, height: 20, rotation: 0 },
    });
    const slice = createNode('slice', {
      transform: { x: 50, y: 50, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(section);
    graph.addNode(slice);

    expect(prepareSiblingAbsorption(graph, section.id)).toBeNull();
    absorbOverlappingNodes(graph, section.id);
    expect(graph.getNode(slice.id)!.parentId).toBeNull();
    expect(graph.getChildIds(section.id)).toEqual([]);

    graph.addNode(inside);
    graph.addNode(outside);

    absorbOverlappingNodes(graph, section.id);

    expect(graph.getNode(inside.id)!.parentId).toBe(section.id);
    expect(graph.getNode(outside.id)!.parentId).toBeNull();
    expect(graph.getNode(slice.id)!.parentId).toBeNull();
  });

  it('does not absorb siblings when section has zero width or height (degenerate bounds)', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 0, height: 100, rotation: 0 },
    });
    const sibling = createNode('rect', {
      transform: { x: 0, y: 50, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(section);
    graph.addNode(sibling);

    absorbOverlappingNodes(graph, section.id);

    // width === 0 triggers the early-return guard before any sibling iteration.
    expect(graph.getNode(sibling.id)!.parentId).toBeNull();
  });

  it('skips siblings larger than the container in either dimension', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const wider = createNode('rect', {
      transform: { x: -50, y: 25, width: 200, height: 50, rotation: 0 },
    });
    const taller = createNode('rect', {
      transform: { x: 25, y: -50, width: 50, height: 200, rotation: 0 },
    });
    const smaller = createNode('rect', {
      transform: { x: 25, y: 25, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(section);
    graph.addNode(wider);
    graph.addNode(taller);
    graph.addNode(smaller);

    absorbOverlappingNodes(graph, section.id);

    // Larger-than-container siblings stay put; only the truly contained one is absorbed.
    expect(graph.getNode(wider.id)!.parentId).toBeNull();
    expect(graph.getNode(taller.id)!.parentId).toBeNull();
    expect(graph.getNode(smaller.id)!.parentId).toBe(section.id);
  });

  it('preserves absolute positions of absorbed siblings', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 150, y: 150, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(section);
    graph.addNode(child);

    absorbOverlappingNodes(graph, section.id);

    const absorbed = graph.getNode(child.id)!;
    expect(absorbed.parentId).toBe(section.id);
    expect(absorbed.components.transform.x).toBe(50);
    expect(absorbed.components.transform.y).toBe(50);
  });

  it('prepares absorption without mutating, then applies it without moving the drawn sibling', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 150, y: 160, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(section);
    graph.addNode(child);

    const before = getWorldTransform(graph, child.id);
    const prepared = prepareSiblingAbsorption(graph, section.id);

    expect(prepared).toEqual({
      targetParentId: section.id,
      children: [{ id: child.id, localX: 50, localY: 60 }],
    });
    expect(graph.getNode(child.id)?.parentId).toBeNull();
    applyPreparedSiblingReparent(graph, prepared!);
    expect(graph.getNode(child.id)?.parentId).toBe(section.id);
    expect(getWorldTransform(graph, child.id)).toMatchObject(before);
  });

  it('revalidates the absorber policy immediately before a prepared move', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 150, y: 160, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(section);
    graph.addNode(child);
    const prepared = prepareSiblingAbsorption(graph, section.id)!;
    graph.updateComponent(section.id, 'instance', {
      componentSetId: 'set',
      variantId: 'variant',
    });

    applyPreparedSiblingReparent(graph, prepared);

    expect(graph.getNode(child.id)?.parentId).toBeNull();
  });

  it('restores prepared siblings to their exact hierarchy slots and transforms', () => {
    const graph = createStandaloneSceneGraph();
    const before = createNode('rect', {
      transform: { x: -50, y: -50, width: 20, height: 20, rotation: 0 },
    });
    const section = createNode('section', {
      transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 },
    });
    const first = createNode('rect', {
      transform: { x: 150, y: 160, width: 20, height: 20, rotation: 12 },
    });
    const second = createNode('rect', {
      transform: { x: 180, y: 190, width: 30, height: 30, rotation: -8 },
    });
    const after = createNode('rect', {
      transform: { x: 400, y: 400, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(before);
    graph.addNode(section);
    graph.addNode(first);
    graph.addNode(second);
    graph.addNode(after);
    const originalOrder = [...graph.getRootIds()];
    const firstTransform = { ...first.components.transform };
    const secondTransform = { ...second.components.transform };

    const reversible = prepareReversibleSiblingReparent(
      graph,
      prepareSiblingAbsorption(graph, section.id)!,
    );
    applyReversibleSiblingReparent(graph, reversible);
    revertReversibleSiblingReparent(graph, reversible);

    expect(graph.getRootIds()).toEqual(originalOrder);
    expect(graph.getNode(first.id)?.components.transform).toEqual(
      firstTransform,
    );
    expect(graph.getNode(second.id)?.components.transform).toEqual(
      secondTransform,
    );
  });

  it('falls back to root when the original parent no longer accepts the sibling', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    const section = createNode('section', {
      transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 150, y: 160, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(parent);
    graph.addNode(section, parent.id);
    graph.addNode(child, parent.id);
    const reversible = prepareReversibleSiblingReparent(
      graph,
      prepareSiblingAbsorption(graph, section.id)!,
    );
    applyReversibleSiblingReparent(graph, reversible);
    expect(graph.getNode(child.id)?.parentId).toBe(section.id);
    const beforeRevert = getWorldTransform(graph, child.id);
    graph.updateComponent(parent.id, 'instance', {
      componentSetId: 'set',
      variantId: 'variant',
    });

    revertReversibleSiblingReparent(graph, reversible);

    expect(graph.getNode(child.id)?.parentId).toBeNull();
    expect(getWorldTransform(graph, child.id)).toMatchObject({
      x: beforeRevert.x,
      y: beforeRevert.y,
    });
  });

  it('rejects a prepared move when absorber and child are no longer siblings', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('section', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    const nestedAbsorber = createNode('section', {
      transform: { x: 20, y: 20, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(outer);
    graph.addNode(nestedAbsorber, outer.id);

    applyPreparedSiblingReparent(graph, {
      targetParentId: nestedAbsorber.id,
      children: [{ id: outer.id, localX: 0, localY: 0 }],
    });

    expect(graph.getNode(outer.id)?.parentId).toBeNull();
    expect(graph.getNode(nestedAbsorber.id)?.parentId).toBe(outer.id);
  });

  it('lets only the first still-sibling absorber claim a prepared child', () => {
    const graph = createStandaloneSceneGraph();
    const first = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const second = createNode('section', {
      transform: { x: 200, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(first);
    graph.addNode(second);
    graph.addNode(child);
    const preparedChild = { id: child.id, localX: 10, localY: 20 };

    applyPreparedSiblingReparent(graph, {
      targetParentId: first.id,
      children: [preparedChild],
    });
    applyPreparedSiblingReparent(graph, {
      targetParentId: second.id,
      children: [preparedChild],
    });

    expect(graph.getNode(child.id)?.parentId).toBe(first.id);
  });

  it('declines when the parenting capability is disabled', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 150, y: 160, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(child);

    expect(getParentingConfig(frame).absorbsSiblingsOnPlace).toBe(false);
    expect(prepareSiblingAbsorption(graph, frame.id)).toBeNull();
  });
});

describe('prepareSiblingAbsorptions: layers placed together', () => {
  const box = (x: number, size: number) => ({
    transform: { x, y: 0, width: size, height: size, rotation: 0 },
  });

  it('lets every placed section absorb, never a layer placed with it', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('section', box(0, 200));
    const b = createNode('section', box(500, 200));
    const placedRect = createNode('rect', box(20, 20));
    const stillA = createNode('rect', box(60, 20));
    const stillB = createNode('rect', box(560, 20));
    for (const node of [a, b, placedRect, stillA, stillB]) graph.addNode(node);

    absorbAfterPlacing(graph, [placedRect.id, a.id, b.id]);

    expect(graph.getNode(stillA.id)!.parentId).toBe(a.id);
    expect(graph.getNode(stillB.id)!.parentId).toBe(b.id);
    expect(graph.getNode(placedRect.id)!.parentId).toBeNull();
  });

  it('gives an overlapped layer to one section only and skips the excluded', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('section', box(0, 200));
    const b = createNode('section', box(100, 200));
    const shared = createNode('rect', box(120, 20));
    const source = createNode('rect', box(140, 20));
    for (const node of [a, b, shared, source]) graph.addNode(node);

    const plans = prepareSiblingAbsorptions(graph, [a.id, b.id], [source.id]);

    expect(plans.map((plan) => plan.targetParentId)).toEqual([a.id]);
    expect(plans[0]!.children.map((child) => child.id)).toEqual([shared.id]);
  });

  it('shares sibling reads when many sections of the same parent are placed together', () => {
    const graph = createStandaloneSceneGraph();
    const sections = Array.from({ length: 24 }, () =>
      createNode('section', box(0, 200)),
    );
    const excluded = createNode('rect', box(40, 20));
    const inside = createNode('rect', box(60, 20));
    const outside = createNode('rect', box(250, 20));
    for (const node of [...sections, excluded, inside, outside])
      graph.addNode(node);

    const getChildIds = vi.spyOn(graph, 'getChildIds');
    const getNode = vi.spyOn(graph, 'getNode');
    try {
      const plans = prepareSiblingAbsorptions(
        graph,
        sections.map((section) => section.id),
        [excluded.id],
      );

      expect(plans).toEqual([
        {
          targetParentId: sections[0]!.id,
          children: [{ id: inside.id, localX: 60, localY: 0 }],
        },
      ]);
      expect(getChildIds.mock.calls.filter(([id]) => id === null)).toHaveLength(
        1,
      );
      expect(
        getNode.mock.calls.filter(([id]) => id === excluded.id),
      ).toHaveLength(0);
      const outsideReads = getNode.mock.calls.filter(
        ([id]) => id === outside.id,
      );
      expect(outsideReads.length).toBeLessThanOrEqual(4);
    } finally {
      getChildIds.mockRestore();
      getNode.mockRestore();
    }
  });
});
