import { describe, expect, it } from 'vitest';
import { uniformValue } from '@repo/shared';
import { getWorldTransform } from '../../src/geometry';
import { createNode } from '../../src/nodes/factory';
import type { NodeType } from '../../src/nodes/types';
import {
  prepareContainedSiblingCapture,
  resolveContainedSiblingCaptureActivation,
} from '../../src/operations/captureContainedSiblings';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout';
import {
  applyReversibleSiblingReparent,
  prepareReversibleSiblingReparent,
  revertReversibleSiblingReparent,
} from '../../src/operations/reparentSiblings';
import { createStandaloneSceneGraph } from '../../src/testing';
import { expectSamePoints, worldCorners } from './_worldPlacement';

describe('reversible contained-sibling capture', () => {
  it('resolves semantic capture activation only for opted-in creation under a freeform parent', () => {
    const graph = createStandaloneSceneGraph();
    const freeform = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    const autoLayout = createNode('frame', {
      transform: { x: 300, y: 0, width: 200, height: 200, rotation: 0 },
      children: { clipContent: true, flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    graph.addNode(freeform);
    graph.addNode(autoLayout);

    expect(
      resolveContainedSiblingCaptureActivation(graph, 'frame', null),
    ).toEqual({ siblingParentId: null });
    expect(
      resolveContainedSiblingCaptureActivation(graph, 'frame', freeform.id),
    ).toEqual({ siblingParentId: freeform.id });
    expect(
      resolveContainedSiblingCaptureActivation(graph, 'section', null),
    ).toEqual({ siblingParentId: null });
    expect(
      resolveContainedSiblingCaptureActivation(graph, 'frame', autoLayout.id),
    ).toBeNull();
    expect(
      resolveContainedSiblingCaptureActivation(graph, 'rect', null),
    ).toBeNull();
  });

  it('captures an eligible lower sibling without moving it visibly and restores it exactly', () => {
    const graph = createStandaloneSceneGraph();
    const before = createNode('rect', {
      transform: { x: -40, y: 0, width: 20, height: 20, rotation: 0 },
    });
    const contained = createNode('frame', {
      transform: { x: 120, y: 130, width: 20, height: 20, rotation: 0 },
    });
    const descendant = createNode('rect', {
      transform: { x: 2, y: 3, width: 5, height: 5, rotation: 0 },
    });
    const frame = createNode('frame', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(before);
    graph.addNode(contained);
    graph.addNode(descendant, contained.id);
    graph.addNode(frame);
    const originalRootOrder = [...graph.getRootIds()];
    const originalTransform = { ...contained.components.transform };
    const worldBefore = getWorldTransform(graph, contained.id);

    const reversible = prepareReversibleSiblingReparent(
      graph,
      prepareContainedSiblingCapture(graph, frame.id)!,
    );

    expect(reversible).not.toBeNull();
    applyReversibleSiblingReparent(graph, reversible!);
    expect(graph.getNode(contained.id)?.parentId).toBe(frame.id);
    expect(graph.getNode(contained.id)?.components.transform).toMatchObject({
      x: 20,
      y: 30,
    });
    expect(graph.getNode(descendant.id)?.parentId).toBe(contained.id);
    expect(getWorldTransform(graph, contained.id)).toMatchObject(worldBefore);

    revertReversibleSiblingReparent(graph, reversible!);
    expect(graph.getNode(contained.id)?.parentId).toBeNull();
    expect(graph.getRootIds()).toEqual(originalRootOrder);
    expect(graph.getNode(contained.id)?.components.transform).toEqual(
      originalTransform,
    );
  });

  it('uses the activation resolved at gesture start when preparing final capture', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 20, y: 20, width: 20, height: 20, rotation: 0 },
    });
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(parent);
    graph.addNode(child, parent.id);
    graph.addNode(frame, parent.id);
    const activation = resolveContainedSiblingCaptureActivation(
      graph,
      'frame',
      parent.id,
    );
    graph.updateComponent(parent.id, 'children', {
      flexLayout: DEFAULT_FLEX_LAYOUT,
    });

    expect(activation).not.toBeNull();
    expect(prepareContainedSiblingCapture(graph, frame.id)).toBeNull();
    expect(
      prepareContainedSiblingCapture(graph, frame.id, activation!),
    ).not.toBeNull();
  });

  it('section captures another section and every other legal child type', () => {
    const graph = createStandaloneSceneGraph();
    const legalChildTypes = [
      'frame',
      'group',
      'rect',
      'ellipse',
      'polygon',
      'star',
      'text',
      'line',
      'arrow',
      'image',
      'path',
      'section',
    ] as const satisfies readonly NodeType[];
    const children = legalChildTypes.map((type, index) =>
      createNode(type, {
        transform: {
          x: 2 + index * 5,
          y: 2 + index * 5,
          width: 2,
          height: 2,
          rotation: 0,
        },
      }),
    );
    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    for (const child of children) graph.addNode(child);
    graph.addNode(section);

    const prepared = prepareContainedSiblingCapture(graph, section.id)!;
    expect(prepared.targetParentId).toBe(section.id);
    expect(prepared.children.map(({ id }) => id)).toEqual(
      children.map(({ id }) => id),
    );
    applyReversibleSiblingReparent(
      graph,
      prepareReversibleSiblingReparent(graph, prepared),
    );
    for (const child of children) {
      expect(graph.getNode(child.id)?.parentId).toBe(section.id);
    }
  });

  it('captures boundary-contained hidden siblings below the frame and excludes ineligible peers', () => {
    const graph = createStandaloneSceneGraph();
    const boundary = createNode('rect', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: false,
        locked: false,
        blendMode: 'normal',
      },
    });
    const protruding = createNode('rect', {
      transform: { x: 99, y: 120, width: 20, height: 20, rotation: 0 },
    });
    const locked = createNode('rect', {
      transform: { x: 120, y: 120, width: 20, height: 20, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: true,
        blendMode: 'normal',
      },
    });
    const rotated = createNode('rect', {
      transform: { x: 140, y: 140, width: 20, height: 20, rotation: 15 },
    });
    const frame = createNode('frame', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    });
    const above = createNode('rect', {
      transform: { x: 160, y: 160, width: 20, height: 20, rotation: 0 },
    });
    for (const node of [boundary, protruding, locked, rotated, frame, above]) {
      graph.addNode(node);
    }

    const reversible = prepareReversibleSiblingReparent(
      graph,
      prepareContainedSiblingCapture(graph, frame.id)!,
    )!;
    applyReversibleSiblingReparent(graph, reversible);

    expect(graph.getChildIds(frame.id)).toEqual([boundary.id, rotated.id]);
    for (const excluded of [protruding, locked, above]) {
      expect(graph.getNode(excluded.id)?.parentId).toBeNull();
    }
  });

  it('captures a transformed box through the complete affine hierarchy', () => {
    const graph = createStandaloneSceneGraph();
    const transformedParent = createNode('frame', {
      transform: {
        x: 300,
        y: 200,
        width: 400,
        height: 400,
        rotation: 31,
        skew: 18,
        flipHorizontal: true,
      },
    });
    const transformedCandidate = createNode('rect', {
      transform: {
        x: 125,
        y: 125,
        width: 30,
        height: 20,
        rotation: 27,
        skew: -16,
        flipHorizontal: true,
      },
    });
    const frame = createNode('frame', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(transformedParent);
    graph.addNode(transformedCandidate, transformedParent.id);
    graph.addNode(frame, transformedParent.id);
    const before = worldCorners(graph, transformedCandidate.id);

    const reversible = prepareReversibleSiblingReparent(
      graph,
      prepareContainedSiblingCapture(graph, frame.id)!,
    );

    expect(reversible).not.toBeNull();
    applyReversibleSiblingReparent(graph, reversible!);
    expect(graph.getNode(transformedCandidate.id)?.parentId).toBe(frame.id);
    expectSamePoints(worldCorners(graph, transformedCandidate.id), before);
  });

  it('accepts only boundary tolerance and rejects a transformed-box protrusion', () => {
    const graph = createStandaloneSceneGraph();
    const withinTolerance = createNode('line', {
      transform: {
        x: -0.5e-6,
        y: 0,
        width: 100,
        height: 1,
        rotation: 0,
      },
    });
    const realProtrusion = createNode('line', {
      transform: { x: -2e-6, y: 20, width: 20, height: 1, rotation: 0 },
    });
    const rotatedPastRawBoundary = createNode('rect', {
      transform: { x: 90, y: 45, width: 10, height: 10, rotation: 45 },
    });
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    for (const node of [
      withinTolerance,
      realProtrusion,
      rotatedPastRawBoundary,
      frame,
    ]) {
      graph.addNode(node);
    }

    const prepared = prepareContainedSiblingCapture(graph, frame.id)!;

    expect(prepared.children.map(({ id }) => id)).toEqual([withinTolerance.id]);
  });

  it('ignores paint and descendant extents while carrying the captured subtree', () => {
    const graph = createStandaloneSceneGraph();
    const candidate = createNode('frame', {
      transform: { x: 20, y: 20, width: 20, height: 20, rotation: 0 },
      strokes: {
        strokes: [
          {
            paint: {
              type: 'solid',
              color: { r: 0, g: 0, b: 0, a: 1 },
            },
            weight: uniformValue(200),
            opacity: 1,
            position: 'outside',
            visible: true,
          },
        ],
      },
      effects: {
        effects: [{ type: 'blur', visible: true, radius: 100 }],
      },
    });
    const visuallyOutsideDescendant = createNode('rect', {
      transform: { x: 500, y: 500, width: 20, height: 20, rotation: 0 },
    });
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(candidate);
    graph.addNode(visuallyOutsideDescendant, candidate.id);
    graph.addNode(frame);

    const reversible = prepareReversibleSiblingReparent(
      graph,
      prepareContainedSiblingCapture(graph, frame.id)!,
    );
    applyReversibleSiblingReparent(graph, reversible);

    expect(graph.getChildIds(frame.id)).toEqual([candidate.id]);
    expect(graph.getNode(visuallyOutsideDescendant.id)?.parentId).toBe(
      candidate.id,
    );
  });

  it('captures only eligible lower roots in order and never pulls a nested descendant independently', () => {
    const graph = createStandaloneSceneGraph();
    const first = createNode('rect', {
      transform: { x: 10, y: 10, width: 10, height: 10, rotation: 0 },
    });
    const uncapturedAncestor = createNode('frame', {
      transform: { x: -20, y: 20, width: 30, height: 30, rotation: 0 },
    });
    const nestedInside = createNode('rect', {
      transform: { x: 25, y: 0, width: 5, height: 5, rotation: 0 },
    });
    const rejectedSection = createNode('section', {
      transform: { x: 30, y: 30, width: 10, height: 10, rotation: 0 },
    });
    const rejectedSlice = createNode('slice', {
      transform: { x: 40, y: 40, width: 10, height: 10, rotation: 0 },
    });
    const second = createNode('frame', {
      transform: { x: 50, y: 50, width: 20, height: 20, rotation: 0 },
    });
    const secondChild = createNode('rect', {
      transform: { x: 2, y: 3, width: 5, height: 5, rotation: 0 },
    });
    const locked = createNode('rect', {
      transform: { x: 75, y: 75, width: 10, height: 10, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: true,
        blendMode: 'normal',
      },
    });
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const above = createNode('rect', {
      transform: { x: 80, y: 80, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(first);
    graph.addNode(uncapturedAncestor);
    graph.addNode(nestedInside, uncapturedAncestor.id);
    graph.addNode(rejectedSection);
    graph.addNode(rejectedSlice);
    graph.addNode(second);
    graph.addNode(secondChild, second.id);
    graph.addNode(locked);
    graph.addNode(frame);
    graph.addNode(above);

    const reversible = prepareReversibleSiblingReparent(
      graph,
      prepareContainedSiblingCapture(graph, frame.id)!,
    );
    applyReversibleSiblingReparent(graph, reversible);

    expect(graph.getChildIds(frame.id)).toEqual([first.id, second.id]);
    expect(graph.getNode(nestedInside.id)?.parentId).toBe(
      uncapturedAncestor.id,
    );
    expect(graph.getNode(secondChild.id)?.parentId).toBe(second.id);
    for (const untouched of [
      uncapturedAncestor,
      rejectedSection,
      rejectedSlice,
      locked,
      above,
    ]) {
      expect(graph.getNode(untouched.id)?.parentId).toBeNull();
    }
  });

  it('reapplies the frozen roots without rescanning later eligible siblings', () => {
    const graph = createStandaloneSceneGraph();
    const original = createNode('rect', {
      transform: { x: 20, y: 20, width: 20, height: 20, rotation: 12 },
    });
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(original);
    graph.addNode(frame);
    const originalTransform = { ...original.components.transform };
    const reversible = prepareReversibleSiblingReparent(
      graph,
      prepareContainedSiblingCapture(graph, frame.id)!,
    );
    applyReversibleSiblingReparent(graph, reversible);

    const laterEligible = createNode('rect', {
      transform: { x: 50, y: 50, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(laterEligible, null, 0);
    revertReversibleSiblingReparent(graph, reversible);
    expect(graph.getNode(original.id)?.components.transform).toEqual(
      originalTransform,
    );

    applyReversibleSiblingReparent(graph, reversible);

    expect(graph.getChildIds(frame.id)).toEqual([original.id]);
    expect(graph.getNode(laterEligible.id)?.parentId).toBeNull();
  });

  it('keeps content safe when later hierarchy changes invalidate exact reversal', () => {
    const graph = createStandaloneSceneGraph();
    const originalParent = createNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
    });
    const original = createNode('rect', {
      transform: { x: 20, y: 20, width: 20, height: 20, rotation: 0 },
    });
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(originalParent);
    graph.addNode(original, originalParent.id);
    graph.addNode(frame, originalParent.id);
    const reversible = prepareReversibleSiblingReparent(
      graph,
      prepareContainedSiblingCapture(graph, frame.id)!,
    );
    applyReversibleSiblingReparent(graph, reversible);
    const beforeFallback = worldCorners(graph, original.id);
    graph.updateComponent(originalParent.id, 'instance', {
      componentSetId: 'set',
      variantId: 'variant',
    });

    revertReversibleSiblingReparent(graph, reversible);

    expect(graph.getNode(original.id)?.parentId).toBeNull();
    expect(graph.getNode(original.id)).toBeDefined();
    expectSamePoints(worldCorners(graph, original.id), beforeFallback);
  });
});
