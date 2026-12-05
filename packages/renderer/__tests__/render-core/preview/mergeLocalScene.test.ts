import { expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { mergedEntries } from '../../../src/render-core/preview/mergeLocalScene';

it('merges ghost, component override and visibility into the real preview entries', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const local = new LocalScene(graph);
    const ghostOwner = local.forOwner('ghost');
    const ghost = createTestNode('rect');
    ghostOwner.addGhost(ghost, null);
    expect(mergedEntries(local).map(({ node }) => node.id)).toEqual([ghost.id]);
    ghostOwner.clear();
    expect(local.isEmpty()).toBe(true);

    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(first, null);
    const override = local.forOwner('override');
    override.overrideNode(first.id, { transform: { x: 99 } });
    const merged = mergedEntries(local).find(
      ({ node }) => node.id === first.id,
    );
    // Keep width from the authored box when applying a partial transform.
    expect(merged?.node.components.transform).toMatchObject({
      x: 99,
      width: 10,
    });
    override.clear();
    expect(local.isEmpty()).toBe(true);
    expect(graph.getNode(first.id)?.components.transform.x).toBe(0);

    const second = createTestNode('rect');
    graph.addNode(second, null);
    local.forOwner('hide').setHidden(first.id, true);
    expect(mergedEntries(local).map(({ node }) => node.id)).toEqual([
      second.id,
    ]);
  } finally {
    graph.destroy();
  }
});

it('carries effective parents and sibling order without rewriting the committed entries', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const frame = createTestNode('frame');
    const first = createTestNode('rect');
    graph.addNode(frame, null);
    graph.addNode(first, frame.id);
    const local = new LocalScene(graph);
    const entriesWithParents = () =>
      mergedEntries(local).map(({ node, parentId }) => [node.id, parentId]);
    expect(entriesWithParents()).toEqual([
      [frame.id, null],
      [first.id, frame.id],
    ]);

    const reparent = local.forOwner('reparent');
    const ghostParent = createTestNode('frame');
    reparent.addGhost(ghostParent, null);
    reparent.reparent(first.id, ghostParent.id);
    const entries = mergedEntries(local);
    const childIndex = entries.findIndex(({ node }) => node.id === first.id);
    const ghostIndex = entries.findIndex(
      ({ node }) => node.id === ghostParent.id,
    );
    expect(ghostIndex).toBeGreaterThanOrEqual(0);
    expect(childIndex).toBeGreaterThan(ghostIndex);
    expect(entries[childIndex]?.parentId).toBe(ghostParent.id);
    expect(entries[childIndex]?.node.parentId).toBe(frame.id);

    reparent.clear();
    expect(local.isEmpty()).toBe(true);
    const second = createTestNode('rect');
    graph.addNode(second, frame.id);
    expect(entriesWithParents()).toEqual([
      [frame.id, null],
      [first.id, frame.id],
      [second.id, frame.id],
    ]);

    // A large fractional index sorts after the committed last sibling.
    local.forOwner('order').reorder(first.id, 'zzz');
    expect(entriesWithParents()).toEqual([
      [frame.id, null],
      [second.id, frame.id],
      [first.id, frame.id],
    ]);
  } finally {
    graph.destroy();
  }
});
