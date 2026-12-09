import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';

/** One detached journal contains changed membership and its precise metadata.
 * Structural changes remain full; incremental prefixes union across batches. */
describe('getRecentNodeChanges', () => {
  it('reports an addition, a transform edit and a detached journal', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const node = createNode('rect');
      graph.addNode(node);

      const added = graph.getRecentNodeChanges();
      expect(added.has(node.id)).toBe(true);
      expect(added.get(node.id)?.touched).toBeUndefined();

      graph.updateComponent(node.id, 'transform', { x: 50 });
      const moved = graph.getRecentNodeChanges();
      expect(moved.has(node.id)).toBe(true);
      expect([...moved.get(node.id)!.touched!]).toEqual(['transform']);

      graph.updateComponent(node.id, 'transform', { y: 99 });
      const first = graph.getRecentNodeChanges();
      expect(first.size).toBe(1);
      expect(graph.getRecentNodeChanges().size).toBe(0);
      expect(first.has(node.id)).toBe(true);
    } finally {
      graph.destroy();
    }
  });

  it('keeps component keys and position-only precision across observer batches', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const node = createNode('rect');
      graph.addNode(node);
      graph.getRecentNodeChanges();
      const fillId = graph.getNode(node.id)!.components.fills!.fills[0]!
        .referenceId!;

      graph.updateCollectionItem(node.id, 'fills', fillId, { opacity: 0.5 });
      const fillKeys = graph.getRecentNodeChanges().get(node.id)?.touched;
      expect(fillKeys).toEqual(new Set(['fills']));

      graph.updateComponent(node.id, 'transform', { x: 10 });
      graph.updateComponent(node.id, 'transform', { y: 20 });
      expect(graph.getRecentNodeChanges().get(node.id)?.positionOnly).toBe(
        true,
      );

      graph.updateComponent(node.id, 'transform', { x: 30 });
      graph.updateComponent(node.id, 'transform', { width: 200 });
      expect(graph.getRecentNodeChanges().get(node.id)?.positionOnly).toBe(
        false,
      );

      graph.updateComponent(node.id, 'transform', { x: 40 });
      graph.getRecentNodeChanges();
      expect(graph.getRecentNodeChanges().size).toBe(0);

      // Two separate observer batches must both survive one later drain.
      graph.updateComponent(node.id, 'transform', { x: 10 });
      graph.updateCollectionItem(node.id, 'fills', fillId, { opacity: 0.25 });
      const keys = graph.getRecentNodeChanges().get(node.id)?.touched;
      expect(keys).toEqual(new Set(['fills', 'transform']));
    } finally {
      graph.destroy();
    }
  });
});

describe('full changes dominate incremental precision until drain', () => {
  it.each([
    'added',
    'recreated',
    'removed',
    'renamed',
    'type-changed',
    'type-and-position-in-one-batch',
  ] as const)('%s is not downgraded to a position-only update', (change) => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect');
    if (change !== 'added') {
      graph.addNode(node);
      graph.getRecentNodeChanges();
      graph.updateComponent(node.id, 'transform', { x: 10 });
    }
    if (change === 'added') graph.addNode(node);
    if (change === 'recreated')
      graph.batchUpdate(() => {
        graph.removeNodeOnly(node.id);
        graph.addNode({ ...createNode('ellipse'), id: node.id });
      });
    if (change === 'removed') graph.removeNodeOnly(node.id);
    if (change === 'renamed') graph.updateNode(node.id, { name: 'New name' });
    if (change === 'type-changed')
      graph.updateNode(node.id, { type: 'ellipse' });
    if (change === 'type-and-position-in-one-batch')
      graph.batchUpdate(() => {
        graph.updateNode(node.id, { type: 'ellipse' });
        graph.updateComponent(node.id, 'transform', { y: 15 });
      });
    if (change !== 'removed')
      graph.updateComponent(node.id, 'transform', { y: 20 });
    const changes = graph.getRecentNodeChanges();
    expect(changes.get(node.id)?.touched).toBeUndefined();
    expect(changes.get(node.id)?.positionOnly).toBeUndefined();
    expect(changes.has(node.id)).toBe(true);
    if (change !== 'removed') {
      graph.updateComponent(node.id, 'transform', { x: 30 });
      const next = graph.getRecentNodeChanges().get(node.id);
      expect(next?.touched).toEqual(new Set(['transform']));
      expect(next?.positionOnly).toBe(true);
    }
    graph.destroy();
  });
});
