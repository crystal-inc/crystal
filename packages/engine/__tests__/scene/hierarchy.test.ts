import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { findInsertionTarget } from '../../src/scene/hierarchy';
import { createInstanceNode, createNode } from '../../src/nodes/factory';
import { canAcceptChildInGraph } from '../../src/nodes/typeConfig';
import { IDENTITY_AFFINE } from '../../src/geometry/affine';
import { setIdGenerator } from '@repo/shared';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

const frameAt = (x: number, y: number, w: number, h: number, rotation = 0) =>
  createNode('frame', { transform: { x, y, width: w, height: h, rotation } });

describe('findInsertionTarget', () => {
  it('finds the deepest container at a point, or the root', () => {
    const g = createStandaloneSceneGraph();
    const outer = frameAt(0, 0, 500, 500);
    g.addNode(outer);
    const inner = frameAt(10, 10, 100, 100);
    g.addNode(inner, outer.id);

    expect(findInsertionTarget(g, { x: 50, y: 50 })).toBe(inner.id);
    expect(findInsertionTarget(g, { x: 200, y: 200 })).toBe(outer.id);
    expect(findInsertionTarget(g, { x: 600, y: 600 })).toBeNull();
  });

  it('never offers a non-container, a locked frame or a component instance', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
    );
    const locked = frameAt(200, 0, 100, 100);
    locked.components.appearance = {
      ...locked.components.appearance,
      locked: true,
    };
    g.addNode(locked);
    const instance = createInstanceNode({
      transform: { x: 400, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: 'set',
      variantId: 'variant',
    });
    g.addNode(instance);

    expect(findInsertionTarget(g, { x: 50, y: 50 })).toBeNull();
    expect(findInsertionTarget(g, { x: 250, y: 50 })).toBeNull();
    expect(findInsertionTarget(g, { x: 450, y: 50 })).toBeNull();
  });

  it('does not enter a clipping frame outside its clip', () => {
    const g = createStandaloneSceneGraph();
    const clip = frameAt(0, 0, 100, 100);
    clip.components.children = {
      ...clip.components.children!,
      clipContent: true,
    };
    g.addNode(clip);
    g.addNode(frameAt(150, 0, 100, 100), clip.id);

    expect(findInsertionTarget(g, { x: 200, y: 50 })).toBeNull();
  });

  it('resolves shared ancestor transforms once through stacked clips', () => {
    const graph = createStandaloneSceneGraph();
    const depth = 60;
    let parentId: string | null = null;
    for (let index = 0; index < depth; index++) {
      const frame = frameAt(1, 1, 200, 200);
      frame.components.children = {
        ...frame.components.children!,
        clipContent: true,
      };
      graph.addNode(frame, parentId);
      parentId = frame.id;
    }

    const getNode = vi.spyOn(graph, 'getNode');
    try {
      expect(findInsertionTarget(graph, { x: 70, y: 70 })).toBe(parentId);
      expect(getNode.mock.calls.length).toBeLessThanOrEqual(depth * 2);
    } finally {
      getNode.mockRestore();
    }
  });

  it('reuses the exact clip result when considering a clipped frame itself', () => {
    const graph = createStandaloneSceneGraph();
    const clip = frameAt(0, 0, 100, 100);
    clip.components.children = {
      ...clip.components.children!,
      clipContent: true,
    };
    graph.addNode(clip);
    const worldAffine = vi.fn(() => IDENTITY_AFFINE);

    expect(
      findInsertionTarget(graph, { x: 110, y: 50 }, { worldAffine }),
    ).toBeNull();
    expect(worldAffine).toHaveBeenCalledTimes(1);
    expect(
      findInsertionTarget(
        graph,
        { x: 110, y: 50 },
        { worldAffine, pointTolerance: 15 },
      ),
    ).toBe(clip.id);
  });

  it('tests a rotated frame in its own space', () => {
    const g = createStandaloneSceneGraph();
    const rotated = frameAt(0, 0, 100, 100, 45);
    g.addNode(rotated);

    // Inside the unrotated box but outside the rotated diamond.
    expect(findInsertionTarget(g, { x: 3, y: 3 })).toBeNull();
    // Outside the unrotated box but inside the diamond.
    expect(findInsertionTarget(g, { x: 50, y: -15 })).toBe(rotated.id);
  });

  it('yields a refused container to its nearest accepting ancestor', () => {
    const g = createStandaloneSceneGraph();
    const outer = frameAt(0, 0, 500, 500);
    g.addNode(outer);
    const inner = frameAt(10, 10, 100, 100);
    g.addNode(inner, outer.id);

    expect(
      findInsertionTarget(
        g,
        { x: 50, y: 50 },
        {
          accepts: (node) => node.id !== inner.id,
        },
      ),
    ).toBe(outer.id);
  });

  it('prefers the refusing frame’s accepting ancestor over a section behind it', () => {
    const g = createStandaloneSceneGraph();
    const section = () =>
      createNode('section', {
        transform: { x: 0, y: 0, width: 100, height: 100 },
      });
    const parent = section();
    g.addNode(parent);
    const behind = section();
    g.addNode(behind, parent.id);
    const front = frameAt(0, 0, 100, 100);
    g.addNode(front, parent.id);
    const child = section();

    expect(
      findInsertionTarget(
        g,
        { x: 50, y: 50 },
        {
          accepts: (node, graph) => canAcceptChildInGraph(graph, node, child),
        },
      ),
    ).toBe(parent.id);
    expect(
      findInsertionTarget(
        g,
        { x: 50, y: 50 },
        {
          accepts: (node, graph) =>
            node.id !== parent.id && canAcceptChildInGraph(graph, node, child),
        },
      ),
    ).toBe(behind.id);
  });
});
