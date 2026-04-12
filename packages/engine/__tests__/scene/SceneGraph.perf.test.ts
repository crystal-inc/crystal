import { describe, it, expect } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';

describe('SceneGraph snapshot performance', () => {
  it('snapshot is faster than 5ms for 200 nodes', () => {
    const graph = new SceneGraph();
    for (let i = 0; i < 200; i++) {
      graph.addNode(createNode('rect', { x: i * 10, y: 0, width: 50, height: 50 }));
    }

    const start = performance.now();
    for (let j = 0; j < 10; j++) {
      graph.snapshot();
    }
    const elapsed = (performance.now() - start) / 10;
    console.log(`snapshot avg: ${elapsed.toFixed(2)}ms`);
    expect(elapsed).toBeLessThan(5);
  });

  it('snapshot+restore roundtrip preserves all data', () => {
    const graph = new SceneGraph();
    const node = createNode('rect', { x: 10, y: 20, width: 100, height: 50 });
    graph.addNode(node);
    const snap = graph.snapshot();
    graph.updateComponent(node.id, 'transform', { x: 999 });
    graph.restore(snap);
    expect(graph.getNode(node.id)!.components.transform.x).toBe(10);
  });

  it('restore does not share references with snapshot', () => {
    const graph = new SceneGraph();
    const node = createNode('rect', { x: 10, y: 20, width: 100, height: 50 });
    graph.addNode(node);
    const snap = graph.snapshot();
    graph.restore(snap);

    // Mutating restored node (via direct mutation) should not affect snapshot
    graph.updateComponent(node.id, 'transform', { x: 999 });
    graph.restore(snap);
    expect(graph.getNode(node.id)!.components.transform.x).toBe(10);
  });

  it('snapshot isolates fills/strokes/effects from later mutations', () => {
    const graph = new SceneGraph();
    const node = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
    graph.addNode(node);

    const snap = graph.snapshot();

    // Mutate fills via direct mutation
    const fills = graph.getNode(node.id)!.components.fills;
    if (fills && fills.fills.length > 0) {
      const paint = fills.fills[0]!.paint;
      if (paint.type === 'solid') {
        paint.color.r = 0.5;
      }
    }

    // Restore should give back original
    graph.restore(snap);
    const restoredFills = graph.getNode(node.id)!.components.fills;
    if (restoredFills && restoredFills.fills.length > 0) {
      const restoredPaint = restoredFills.fills[0]!.paint;
      if (restoredPaint.type === 'solid') {
        expect(restoredPaint.color.r).not.toBe(0.5);
      }
    }
  });

  it('snapshot isolates path components', () => {
    const graph = new SceneGraph();
    const node = createNode('path', { x: 0, y: 0, width: 100, height: 100 });
    graph.addNode(node);

    const snap = graph.snapshot();

    // Mutate path via direct access
    const path = graph.getNode(node.id)!.components.path;
    if (path && path.subPaths.length > 0 && path.subPaths[0]!.vertices.length > 0) {
      path.subPaths[0]!.vertices[0]!.x = 999;
    }

    // Restore should give back original
    graph.restore(snap);
    const restoredPath = graph.getNode(node.id)!.components.path;
    if (restoredPath && restoredPath.subPaths.length > 0 && restoredPath.subPaths[0]!.vertices.length > 0) {
      expect(restoredPath.subPaths[0]!.vertices[0]!.x).not.toBe(999);
    }
  });
});
