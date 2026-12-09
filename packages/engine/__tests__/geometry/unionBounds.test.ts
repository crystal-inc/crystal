import { describe, it, expect, beforeEach } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { getUnionWorldBounds } from '../../src/geometry/bounds';
import { setIdGenerator } from '@repo/shared';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('getUnionWorldBounds', () => {
  it('distinguishes empty and unknown selections from an existing singleton', () => {
    const graph = createStandaloneSceneGraph();
    try {
      expect(getUnionWorldBounds(graph, [])).toBeNull();
      expect(getUnionWorldBounds(graph, ['missing-1', 'missing-2'])).toBeNull();
      const single = createNode('rect', {
        transform: { x: 10, y: 20, width: 30, height: 40, rotation: 0 },
      });
      graph.addNode(single);
      expect(getUnionWorldBounds(graph, [single.id])).toEqual({
        x: 10,
        y: 20,
        width: 30,
        height: 40,
      });
      const small = createNode('rect', {
        transform: { x: 10, y: 20, width: 5, height: 5, rotation: 0 },
      });
      graph.addNode(small);
      expect(getUnionWorldBounds(graph, ['does-not-exist', small.id])).toEqual({
        x: 10,
        y: 20,
        width: 5,
        height: 5,
      });
    } finally {
      graph.destroy();
    }
  });

  it('returns the enclosing bbox for multiple disjoint nodes', () => {
    const g = createStandaloneSceneGraph();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 200, y: 50, width: 50, height: 200, rotation: 0 },
    });
    g.addNode(a);
    g.addNode(b);
    expect(getUnionWorldBounds(g, [a.id, b.id])).toEqual({
      x: 0,
      y: 0,
      width: 250,
      height: 250,
    });
  });
});
