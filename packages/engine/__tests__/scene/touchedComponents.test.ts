import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';

/** One detached journal contains changed membership and its precise metadata.
 * Structural changes remain full; incremental prefixes union across batches. */
describe('getRecentNodeChanges', () => {
  it('keeps x/y-only transform writes distinct from a size change across batches', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect');
    graph.addNode(node);
    graph.getRecentNodeChanges();

    graph.updateComponent(node.id, 'transform', { x: 10 });
    graph.updateComponent(node.id, 'transform', { y: 20 });
    expect(graph.getRecentNodeChanges().get(node.id)?.positionOnly).toBe(true);

    graph.updateComponent(node.id, 'transform', { x: 30 });
    graph.updateComponent(node.id, 'transform', { width: 200 });
    expect(graph.getRecentNodeChanges().get(node.id)?.positionOnly).toBe(false);

    graph.updateComponent(node.id, 'transform', { x: 40 });
    graph.getRecentNodeChanges();
    expect(graph.getRecentNodeChanges().size).toBe(0);
  });

  it('a transform edit reports exactly {transform}', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    // Drain the structural "added" change first.
    graph.getRecentNodeChanges();

    graph.updateComponent(node.id, 'transform', { x: 50 });

    const changes = graph.getRecentNodeChanges();
    expect(changes.has(node.id)).toBe(true);
    expect([...changes.get(node.id)!.touched!]).toEqual(['transform']);
  });

  it('a fills edit reports {fills} and NOT transform', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    graph.getRecentNodeChanges();

    // rect ships with default fills; patch the first fill's opacity.
    const fillId = graph.getNode(node.id)!.components.fills!.fills[0]!.referenceId!;
    graph.updateCollectionItem(node.id, 'fills', fillId, { opacity: 0.5 });

    const keys = graph.getRecentNodeChanges().get(node.id)?.touched;
    expect(keys).toBeDefined();
    expect(keys!.has('fills')).toBe(true);
    expect(keys!.has('transform')).toBe(false);
  });

  it('unions component keys across multiple batches before a single drain', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    graph.getRecentNodeChanges();

    // Two separate observer batches between drains.
    graph.updateComponent(node.id, 'transform', { x: 10 });
    const fillId = graph.getNode(node.id)!.components.fills!.fills[0]!.referenceId!;
    graph.updateCollectionItem(node.id, 'fills', fillId, { opacity: 0.25 });

    const keys = graph.getRecentNodeChanges().get(node.id)?.touched;
    expect(keys).toBeDefined();
    expect([...keys!].sort()).toEqual(['fills', 'transform']);
  });

  it('a freshly ADDED node is reported as a full change', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);

    const changes = graph.getRecentNodeChanges();

    expect(changes.has(node.id)).toBe(true);
    expect(changes.get(node.id)?.touched).toBeUndefined();
  });

  it('drain clears: a second immediate read returns empty', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    graph.getRecentNodeChanges();

    graph.updateComponent(node.id, 'transform', { y: 99 });

    const first = graph.getRecentNodeChanges();
    expect(first.size).toBe(1);

    const second = graph.getRecentNodeChanges();
    expect(second.size).toBe(0);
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
