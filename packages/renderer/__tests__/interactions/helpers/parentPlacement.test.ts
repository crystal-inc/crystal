import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type { Affine2D } from '@repo/engine/geometry';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { parentPlacement } from '../../../src/interactions/helpers/parentPlacement';

// A quarter turn about the origin, then a shift to (100, 50).
const TURNED: Affine2D = { a: 0, b: 1, c: -1, d: 0, tx: 100, ty: 50 };

function scene() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 30, y: 40, width: 200, height: 100, rotation: 0 },
    }),
    id: 'plain',
  });
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 100, y: 50, width: 200, height: 100, rotation: 90 },
      children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
    }),
    id: 'flow',
  });
  return graph;
}

describe('parentPlacement', () => {
  it('translates by the world offset under an ordinary parent and the root', () => {
    const graph = scene();
    const affine = () => {
      throw new Error('an ordinary parent must not read the layout affine');
    };
    const plain = parentPlacement(graph, 'plain', affine);
    expect(plain.toLocal({ x: 50, y: 60 }, { width: 10, height: 10 })).toEqual({
      x: 20,
      y: 20,
    });
    expect(plain.toWorld({ x: 20, y: 20 })).toEqual({ x: 50, y: 60 });
    expect(
      parentPlacement(graph, null, affine).toLocal({ x: 5, y: 6 }),
    ).toEqual({ x: 5, y: 6 });
  });

  it('carries a box centre through an Auto Layout parent affine, both ways', () => {
    const flow = parentPlacement(scene(), 'flow', () => TURNED);
    const size = { width: 20, height: 10 };
    // Local centre (20, 10) turns to world (90, 70); the top-left follows it.
    const world = flow.toWorld({ x: 10, y: 5 }, size);
    expect(world.x).toBeCloseTo(80);
    expect(world.y).toBeCloseTo(65);
    const local = flow.toLocal(world, size);
    expect(local.x).toBeCloseTo(10);
    expect(local.y).toBeCloseTo(5);
  });
});
