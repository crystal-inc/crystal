import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { alignNodes } from '../../src/operations/alignNodes';
import { createNode } from '../../src/nodes/factory';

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
    // bbox left = min(10, 200, 100) = 10
    expect(r.get('a')!.x).toBe(10);
    expect(r.get('b')!.x).toBe(10);
    expect(r.get('c')!.x).toBe(10);
  });

  it('aligns vertical=end (bottom) to bbox bottom', () => {
    const graph = setup();
    const r = alignNodes(graph, ['a', 'b', 'c'], 'vertical', 'end');
    // bbox bottom = max(120, 70, 40) = 120; each y = 120 - height = 120 - 20 = 100
    expect(r.get('a')!.y).toBe(100);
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

  it('returns empty map for empty selection', () => {
    const graph = createStandaloneSceneGraph();
    expect(alignNodes(graph, [], 'horizontal', 'start').size).toBe(0);
  });
});
