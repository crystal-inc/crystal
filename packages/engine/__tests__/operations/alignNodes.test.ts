import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { alignNodes } from '../../src/operations/alignNodes';
import { createNode } from '../../src/nodes/factory';
import { getNodeWorldBounds } from '../../src/geometry';
import type { SceneGraphLike } from '../../src/scene/SceneGraphLike';

function rect(id: string, x: number, y: number, width = 50, height = 20) {
  return {
    ...createNode('rect', {
      transform: { x, y, width, height, rotation: 0 },
    }),
    id,
  };
}

function frame(id: string, x: number, y: number, rotation = 0) {
  return {
    ...createNode('frame', {
      transform: { x, y, width: 400, height: 400, rotation },
    }),
    id,
  };
}

function apply(
  graph: SceneGraphLike,
  moves: Map<string, { x?: number; y?: number }>,
) {
  for (const [id, partial] of moves)
    graph.updateComponent(id, 'transform', partial);
}

function setup() {
  const graph = createStandaloneSceneGraph();
  const a = {
    ...createNode('rect', {
      transform: { x: 10, y: 100, width: 50, height: 20, rotation: 0 },
    }),
    id: 'a',
  };
  const b = {
    ...createNode('rect', {
      transform: { x: 200, y: 50, width: 50, height: 20, rotation: 0 },
    }),
    id: 'b',
  };
  const c = {
    ...createNode('rect', {
      transform: { x: 100, y: 20, width: 50, height: 20, rotation: 0 },
    }),
    id: 'c',
  };
  graph.addNode(a);
  graph.addNode(b);
  graph.addNode(c);
  return graph;
}

describe('alignNodes', () => {
  it('aligns horizontal=start (left) to bbox left', () => {
    const graph = setup();
    const r = alignNodes(graph, ['a', 'b', 'c'], 'horizontal', 'start');
    // bbox left = min(10, 200, 100) = 10; 'a' is already there.
    expect(r.has('a')).toBe(false);
    expect(r.get('b')!.x).toBe(10);
    expect(r.get('c')!.x).toBe(10);
  });

  it('aligns vertical=end (bottom) to bbox bottom', () => {
    const graph = setup();
    const r = alignNodes(graph, ['a', 'b', 'c'], 'vertical', 'end');
    // bbox bottom = max(120, 70, 40) = 120; each y = 120 - height = 120 - 20 = 100
    expect(r.has('a')).toBe(false);
    expect(r.get('b')!.y).toBe(100);
    expect(r.get('c')!.y).toBe(100);
  });

  it('aligns horizontal=center to bbox centre', () => {
    const graph = setup();
    const r = alignNodes(graph, ['a', 'b', 'c'], 'horizontal', 'center');
    // bbox: left=10, right=200+50=250, centre=130; each x = 130 - 50/2 = 105
    expect(r.get('a')!.x).toBe(105);
    expect(r.get('b')!.x).toBe(105);
    expect(r.get('c')!.x).toBe(105);
  });

  it('writes a nested layer’s new position in its parent’s space', () => {
    const graph = setup();
    const frame = {
      ...createNode('frame', {
        transform: { x: 300, y: 0, width: 200, height: 200, rotation: 0 },
      }),
      id: 'frame',
    };
    graph.addNode(frame);
    const nested = {
      ...createNode('rect', {
        transform: { x: 40, y: 10, width: 50, height: 20, rotation: 0 },
      }),
      id: 'nested',
    };
    graph.addNode(nested, frame.id);
    const r = alignNodes(graph, ['a', 'nested'], 'horizontal', 'start');
    // World left of the selection is 10: the nested layer (world 340) moves
    // 330 left, so its LOCAL x becomes 40 - 330 = -290, not 10.
    expect(r.get('nested')).toEqual({ x: -290 });
    expect(r.has('a')).toBe(false);
  });

  it('moves a layer in a rotated frame along both local axes', () => {
    const graph = setup();
    const frame = {
      ...createNode('frame', {
        transform: { x: 300, y: 0, width: 200, height: 200, rotation: 90 },
      }),
      id: 'frame',
    };
    graph.addNode(frame);
    const nested = {
      ...createNode('rect', {
        transform: { x: 40, y: 10, width: 50, height: 20, rotation: 0 },
      }),
      id: 'nested',
    };
    graph.addNode(nested, frame.id);
    const r = alignNodes(graph, ['a', 'nested'], 'vertical', 'end');
    // The nested layer is drawn turned 90°: world box 20 wide, 50 tall,
    // bottom at 90. Aligning to a's bottom (120) moves it 30 down the world,
    // which under a 90° parent is +30 along the parent's LOCAL x only.
    expect(r.get('nested')).toEqual({ x: 70 });
  });

  it('returns empty map for empty selection', () => {
    const graph = createStandaloneSceneGraph();
    expect(alignNodes(graph, [], 'horizontal', 'start').size).toBe(0);
  });

  it('aligns children of a frame at (100,100) in world space, written parent-relative', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(frame('f', 100, 100));
    graph.addNode(rect('a', 10, 10), 'f');
    graph.addNode(rect('b', 60, 80), 'f');
    const r = alignNodes(graph, ['a', 'b'], 'horizontal', 'start');
    expect(r.get('b')).toEqual({ x: 10 });
    apply(graph, r);
    expect(getNodeWorldBounds(graph, 'a').x).toBe(110);
    expect(getNodeWorldBounds(graph, 'b').x).toBe(110);
  });

  it('aligns a selection spanning two frames on screen', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(frame('f1', 0, 0));
    graph.addNode(frame('f2', 500, 200));
    graph.addNode(rect('a', 50, 30), 'f1');
    graph.addNode(rect('b', 20, 10), 'f2');
    // World tops: a = 30, b = 210. Align top → both at world y = 30.
    const r = alignNodes(graph, ['a', 'b'], 'vertical', 'start');
    apply(graph, r);
    expect(graph.getNode('b')!.components.transform.y).toBe(-170);
    expect(getNodeWorldBounds(graph, 'a').y).toBe(30);
    expect(getNodeWorldBounds(graph, 'b').y).toBe(30);
  });

  it('skips a selected child whose parent is also selected', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(frame('f', 100, 100));
    graph.addNode(rect('child', 10, 10), 'f');
    graph.addNode(rect('other', 0, 600));
    const r = alignNodes(graph, ['f', 'child', 'other'], 'horizontal', 'start');
    expect(r.has('child')).toBe(false);
    apply(graph, r);
    // The frame carries its child: world offset inside the frame is unchanged.
    expect(getNodeWorldBounds(graph, 'f').x).toBe(0);
    expect(getNodeWorldBounds(graph, 'child').x).toBe(10);
  });

  it('moves a child of a rotated frame along the world axis', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(frame('f', 0, 0, 90));
    graph.addNode(rect('a', 100, 100, 20, 20), 'f');
    graph.addNode(rect('b', 0, 0, 20, 20));
    const before = getNodeWorldBounds(graph, 'a');
    const r = alignNodes(graph, ['a', 'b'], 'horizontal', 'start');
    apply(graph, r);
    const after = getNodeWorldBounds(graph, 'a');
    expect(after.x).toBeCloseTo(Math.min(before.x, 0), 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });
});
