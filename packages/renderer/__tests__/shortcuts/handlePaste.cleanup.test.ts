import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { maybeCleanupNode } from '@repo/engine/operations';

describe('paste cleanup contract', () => {
  it('iterating pasted root ids and calling maybeCleanupNode drops zero-size entries', () => {
    const graph = createStandaloneSceneGraph();
    const good = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    const bad = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    graph.addNode(good);
    graph.addNode(bad);
    // Drive bad to zero width post-add (bypasses factory validation).
    graph.updateComponent(bad.id, 'transform', { width: 0 });

    const newIds = [good.id, bad.id];
    for (const id of newIds) maybeCleanupNode(graph, id);

    expect(graph.getNode(good.id)).toBeDefined();
    expect(graph.getNode(bad.id)).toBeUndefined();
  });

  it('selects only survivors after cleanup', () => {
    const graph = createStandaloneSceneGraph();
    const good = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    const bad = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    graph.addNode(good);
    graph.addNode(bad);
    graph.updateComponent(bad.id, 'transform', { width: 0 });

    const newIds = [good.id, bad.id];
    for (const id of newIds) maybeCleanupNode(graph, id);
    const survivors = newIds.filter((id) => graph.getNode(id) !== undefined);

    expect(survivors).toEqual([good.id]);
  });
});
