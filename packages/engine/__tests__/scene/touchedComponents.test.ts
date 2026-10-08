import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';

/**
 * `getRecentTouchedComponents()` exposes WHICH component keys changed per
 * node since the last drain — the precise companion to the id-only
 * `getRecentChangedNodeIds()`. Renderer uses it to skip geometry
 * re-tessellation on transform-only edits.
 *
 * Semantics:
 *  - incremental component edits → precise key set (e.g. `{'transform'}`).
 *  - structural ops (added / recreated / removed) → node is ABSENT from the
 *    touched map even though it IS in the changed-ids set ⇒ "full update".
 *  - unions across multiple observer batches between two polls.
 *  - drain clears (swap-and-clear), mirroring `getRecentChangedNodeIds()`.
 */
describe('getRecentTouchedComponents', () => {
  it('keeps x/y-only transform writes distinct from a size change across batches', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect');
    graph.addNode(node);
    graph.getRecentChangedNodeIds();

    graph.updateComponent(node.id, 'transform', { x: 10 });
    graph.updateComponent(node.id, 'transform', { y: 20 });
    expect(graph.getRecentTransformPositionOnly().get(node.id)).toBe(true);
    graph.getRecentChangedNodeIds();

    graph.updateComponent(node.id, 'transform', { x: 30 });
    graph.updateComponent(node.id, 'transform', { width: 200 });
    expect(graph.getRecentTransformPositionOnly().get(node.id)).toBe(false);
    graph.getRecentChangedNodeIds();

    graph.updateComponent(node.id, 'transform', { x: 40 });
    graph.getRecentChangedNodeIds();
    expect(graph.getRecentTransformPositionOnly().size).toBe(0);
  });

  it('a transform edit reports exactly {transform}', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    // Drain the structural "added" change first.
    graph.getRecentChangedNodeIds();
    graph.getRecentTouchedComponents();

    graph.updateComponent(node.id, 'transform', { x: 50 });

    const touched = graph.getRecentTouchedComponents();
    expect(touched.has(node.id)).toBe(true);
    expect([...touched.get(node.id)!]).toEqual(['transform']);
  });

  it('a fills edit reports {fills} and NOT transform', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    graph.getRecentChangedNodeIds();
    graph.getRecentTouchedComponents();

    // rect ships with default fills; patch the first fill's opacity.
    graph.updateCollectionItem(node.id, 'fills', 0, { opacity: 0.5 });

    const keys = graph.getRecentTouchedComponents().get(node.id);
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
    graph.getRecentChangedNodeIds();
    graph.getRecentTouchedComponents();

    // Two separate observer batches between drains.
    graph.updateComponent(node.id, 'transform', { x: 10 });
    graph.updateCollectionItem(node.id, 'fills', 0, { opacity: 0.25 });

    const keys = graph.getRecentTouchedComponents().get(node.id);
    expect(keys).toBeDefined();
    expect([...keys!].sort()).toEqual(['fills', 'transform']);
  });

  it('a freshly ADDED node is in changed-ids but ABSENT from touched (structural = full)', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);

    const changed = graph.getRecentChangedNodeIds();
    const touched = graph.getRecentTouchedComponents();

    expect(changed.has(node.id)).toBe(true);
    expect(touched.has(node.id)).toBe(false);
  });

  it('drain clears: a second immediate read returns empty', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    graph.getRecentChangedNodeIds();
    graph.getRecentTouchedComponents();

    graph.updateComponent(node.id, 'transform', { y: 99 });

    const first = graph.getRecentTouchedComponents();
    expect(first.size).toBe(1);

    const second = graph.getRecentTouchedComponents();
    expect(second.size).toBe(0);
  });

  it('draining changed-ids also drains the touched map (lockstep / no stale leak)', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    graph.getRecentChangedNodeIds();
    graph.getRecentTouchedComponents();

    graph.updateComponent(node.id, 'transform', { x: 7 });

    // Simulate the renderer's page-switch stale-discard path, which calls
    // ONLY getRecentChangedNodeIds(). The touched map must not leak into the
    // next poll.
    graph.getRecentChangedNodeIds();

    expect(graph.getRecentTouchedComponents().size).toBe(0);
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
      graph.getRecentChangedNodeIds();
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
    expect(graph.getRecentTouchedComponents().has(node.id)).toBe(false);
    expect(graph.getRecentTransformPositionOnly().has(node.id)).toBe(false);
    expect(graph.getRecentChangedNodeIds().has(node.id)).toBe(true);
    if (change !== 'removed') {
      graph.updateComponent(node.id, 'transform', { x: 30 });
      expect(graph.getRecentTouchedComponents().get(node.id)).toEqual(
        new Set(['transform']),
      );
      expect(graph.getRecentTransformPositionOnly().get(node.id)).toBe(true);
    }
    graph.destroy();
  });
});
