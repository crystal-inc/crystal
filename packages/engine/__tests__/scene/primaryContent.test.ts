import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes';
import { getNodeRotatedVisualBounds, unionBounds } from '../../src/geometry';
import { getPrimaryContent, getVisibleContentBounds } from '../../src/scene';
import { createStandaloneSceneGraph } from '../../src/testing';

function frame(x: number, y: number, width: number, height: number) {
  return createNode('frame', {
    transform: { x, y, width, height, rotation: 0 },
    children: { clipContent: false },
  });
}

describe('getPrimaryContent', () => {
  it('single cluster equals getVisibleContentBounds', () => {
    const graph = createStandaloneSceneGraph();
    const a = frame(0, 0, 400, 800);
    const b = frame(450, 0, 300, 300);
    const c = frame(800, 400, 200, 400);
    for (const node of [a, b, c]) graph.addNode(node);

    const primary = getPrimaryContent(graph)!;
    expect(primary.bounds).toEqual(getVisibleContentBounds(graph));
    expect(primary.rootIds).toEqual([a.id, b.id, c.id]);
  });

  it('drops far small outliers', () => {
    const graph = createStandaloneSceneGraph();
    const main = [frame(0, 0, 1200, 1500), frame(1200, 0, 1200, 1500)];
    const outliers = [frame(0, 8249, 24, 24), frame(40, 8249, 24, 24)];
    for (const node of [...main, ...outliers]) graph.addNode(node);

    const primary = getPrimaryContent(graph)!;
    expect(primary.bounds.y + primary.bounds.height).toBeLessThan(2000);
    expect(primary.rootIds).toEqual(main.map((node) => node.id));
  });

  it('picks the largest cluster over a distant one', () => {
    const graph = createStandaloneSceneGraph();
    const sketch = frame(-83545, 0, 2336, 1720);
    const near = [
      frame(0, 0, 3000, 2000),
      frame(3000, 0, 3000, 2000),
      frame(0, 2000, 6000, 2000),
    ];
    graph.addNode(sketch);
    for (const node of near) graph.addNode(node);

    const primary = getPrimaryContent(graph)!;
    expect(primary.bounds).toEqual({ x: 0, y: 0, width: 6000, height: 4000 });
    expect(primary.rootIds).toEqual(near.map((node) => node.id));
  });

  it('measures an ordinary root by its own box, not its overflowing children', () => {
    const graph = createStandaloneSceneGraph();
    const root = frame(0, 0, 1000, 800);
    graph.addNode(root);
    graph.addNode(frame(50000, 0, 100, 100), root.id);

    const primary = getPrimaryContent(graph)!;
    expect(primary.rootIds).toEqual([root.id]);
    expect(primary.bounds).toEqual(getNodeRotatedVisualBounds(graph, root.id));
    expect(primary.bounds.x + primary.bounds.width).toBeLessThanOrEqual(1000);
  });

  it('component set at root counts by its painted variants', () => {
    const graph = createStandaloneSceneGraph();
    const set = createNode('frame', {
      transform: { x: 0, y: 0, width: 1000, height: 1000, rotation: 0 },
      children: { clipContent: false },
      componentSet: { defaultVariantId: 'v1', variantAxes: [] },
    });
    const v1 = frame(20, 20, 100, 60);
    const v2 = frame(20, 120, 100, 60);
    graph.addNode(set);
    graph.addNode(v1, set.id);
    graph.addNode(v2, set.id);

    const primary = getPrimaryContent(graph)!;
    expect(primary.rootIds).toEqual([set.id]);
    expect(primary.bounds).toEqual(
      unionBounds([
        getNodeRotatedVisualBounds(graph, v1.id),
        getNodeRotatedVisualBounds(graph, v2.id),
      ]),
    );
  });

  it('hidden roots are ignored', () => {
    const graph = createStandaloneSceneGraph();
    const hidden = createNode('frame', {
      transform: { x: 0, y: 0, width: 5000, height: 5000, rotation: 0 },
      appearance: { visible: false },
    });
    const shown = frame(90000, 0, 100, 100);
    graph.addNode(hidden);
    graph.addNode(shown);

    const primary = getPrimaryContent(graph)!;
    expect(primary.rootIds).toEqual([shown.id]);
    expect(primary.bounds).toEqual({ x: 90000, y: 0, width: 100, height: 100 });
  });

  it('breaks an area tie towards the top-left cluster', () => {
    const graph = createStandaloneSceneGraph();
    const lower = frame(0, 10000, 100, 100);
    const upper = frame(10000, 0, 100, 100);
    graph.addNode(lower);
    graph.addNode(upper);

    expect(getPrimaryContent(graph)!.rootIds).toEqual([upper.id]);
  });

  it('empty page → null', () => {
    expect(getPrimaryContent(createStandaloneSceneGraph())).toBeNull();
  });
});
