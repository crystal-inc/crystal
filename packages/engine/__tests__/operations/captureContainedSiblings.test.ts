import { describe, expect, it } from 'vitest';
import { getWorldTransform } from '../../src/geometry';
import { createNode } from '../../src/nodes/factory';
import {
  applyReversibleContainedSiblingCapture,
  prepareReversibleContainedSiblingCapture,
  revertReversibleContainedSiblingCapture,
} from '../../src/operations/captureContainedSiblings';
import { createStandaloneSceneGraph } from '../../src/testing';

describe('reversible contained-sibling capture', () => {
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

    const reversible = prepareReversibleContainedSiblingCapture(
      graph,
      frame.id,
    );

    expect(reversible).not.toBeNull();
    applyReversibleContainedSiblingCapture(graph, reversible!);
    expect(graph.getNode(contained.id)?.parentId).toBe(frame.id);
    expect(graph.getNode(descendant.id)?.parentId).toBe(contained.id);
    expect(getWorldTransform(graph, contained.id)).toMatchObject(worldBefore);

    revertReversibleContainedSiblingCapture(graph, reversible!);
    expect(graph.getRootIds()).toEqual(originalRootOrder);
    expect(graph.getNode(contained.id)?.components.transform).toEqual(
      originalTransform,
    );
  });

  it('does nothing when the container type has not opted into drag capture', () => {
    const graph = createStandaloneSceneGraph();
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
    });
    const ordinaryShape = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(child);
    graph.addNode(ordinaryShape);

    expect(
      prepareReversibleContainedSiblingCapture(graph, ordinaryShape.id),
    ).toBeNull();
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

    const reversible = prepareReversibleContainedSiblingCapture(
      graph,
      frame.id,
    )!;
    applyReversibleContainedSiblingCapture(graph, reversible);

    expect(graph.getChildIds(frame.id)).toEqual([boundary.id]);
    for (const excluded of [protruding, locked, rotated, above]) {
      expect(graph.getNode(excluded.id)?.parentId).toBeNull();
    }
  });
});
