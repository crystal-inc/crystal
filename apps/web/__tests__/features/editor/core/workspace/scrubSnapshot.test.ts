/**
 * `snapshotNodes` / `restoreNodes` back the live-scrub session's revert +
 * commit. A snapshot holds the affected nodes by reference (the shadow is
 * structurally shared), and a restore rewrites ONLY the components whose
 * reference actually changed — scalar via `updateComponent`, array-backed
 * collections (fills/strokes/effects) per item. Asserted against a real
 * standalone SceneGraph.
 */
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { createDefaultFill } from '@repo/paint';
import { snapshotNodes, restoreNodes } from '@/features/editor/core/workspace/scrubSnapshot';

describe('scrubSnapshot', () => {
  it('restores a scalar component field changed after the snapshot', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', { transform: { x: 10, y: 0, width: 20, height: 20 } }),
      id: 'a',
    });

    const snap = snapshotNodes(graph, ['a']);
    graph.updateComponent('a', 'transform', { x: 999 });
    expect(graph.getNode('a')?.components.transform.x).toBe(999);

    restoreNodes(graph, snap);
    expect(graph.getNode('a')?.components.transform.x).toBe(10);
  });

  it('restores a collection item field (fill opacity) changed after the snapshot', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('rect', { fills: { fills: [createDefaultFill()] } }), id: 'a' });
    const startOpacity = graph.getNode('a')!.components.fills!.fills[0]!.opacity;

    const snap = snapshotNodes(graph, ['a']);
    graph.updateCollectionItem('a', 'fills', 0, { opacity: 0.123 });
    expect(graph.getNode('a')?.components.fills?.fills[0]?.opacity).toBe(0.123);

    restoreNodes(graph, snap);
    expect(graph.getNode('a')?.components.fills?.fills[0]?.opacity).toBe(startOpacity);
  });

  it('leaves gesture-untouched components alone (reference-diff skip)', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('rect', { fills: { fills: [createDefaultFill()] } }), id: 'a' });

    const snap = snapshotNodes(graph, ['a']);
    const fillsRefBefore = graph.getNode('a')!.components.fills;
    // The gesture only touches transform.
    graph.updateComponent('a', 'transform', { x: 5 });
    restoreNodes(graph, snap);

    // transform reverted; the fills component was never rewritten, so structural
    // sharing keeps its exact reference across the whole cycle.
    expect(graph.getNode('a')?.components.transform.x).toBe(0);
    expect(graph.getNode('a')!.components.fills).toBe(fillsRefBefore);
  });

  it('rebuilds a collection whose length changed during the gesture', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('rect', { fills: { fills: [createDefaultFill()] } }), id: 'a' });

    const snap = snapshotNodes(graph, ['a']);
    graph.insertCollectionItem('a', 'fills', createDefaultFill());
    expect(graph.getNode('a')?.components.fills?.fills.length).toBe(2);

    restoreNodes(graph, snap);
    expect(graph.getNode('a')?.components.fills?.fills.length).toBe(1);
  });

  it('is a no-op for ids missing from the graph', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('rect'), id: 'a' });
    const snap = snapshotNodes(graph, ['a']);
    graph.removeNode('a');
    expect(() => restoreNodes(graph, snap)).not.toThrow();
    expect(graph.getNode('a')).toBeUndefined();
  });
});
