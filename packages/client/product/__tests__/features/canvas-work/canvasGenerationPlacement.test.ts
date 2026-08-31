import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { canvasGenerationPlacement } from '@/features/canvas-work/canvasGenerationPlacement';

const root = (id: string, x: number, width: number) => ({
  ...createNode('frame', {
    transform: { x, y: 0, width, height: 100, rotation: 0 },
  }),
  id,
});

describe('canvasGenerationPlacement', () => {
  it('starts at the origin on an empty page', () => {
    expect(canvasGenerationPlacement(createStandaloneSceneGraph())).toEqual({
      x: 0,
      y: 0,
      width: 960,
    });
  });

  it('clears the right-most edge of every root, not just the last one', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(root('a', 0, 200));
    graph.addNode(root('b', 400, 500)); // right edge 900 — the widest reach
    graph.addNode(root('c', 300, 100)); // added last, but ends at 400

    expect(canvasGenerationPlacement(graph).x).toBe(980);
  });

  it('ignores nested nodes, whose coordinates are not world-space', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(root('parent', 0, 200));
    // A child's transform is relative to its parent; treating it as a page coordinate would push
    // the column somewhere no root actually reaches.
    graph.addNode(
      { ...root('child', 5000, 100), parentId: 'parent' },
      'parent',
    );

    expect(canvasGenerationPlacement(graph).x).toBe(280);
  });
});
