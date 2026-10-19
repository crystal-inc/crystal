import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { expect, it, vi } from 'vitest';

it('invalidates a group once per batch without changing per-node notifications', () => {
  const graph = createStandaloneSceneGraph();
  const nodes = Array.from({ length: 400 }, () => createNode('rect'));
  const extra = createNode('ellipse');
  graph.batchUpdate(() => {
    for (const node of [...nodes, extra]) graph.addNode(node);
  });
  const group = vi.fn();
  const individual = vi.fn();
  const stopGroup = graph.subscribeNodes(
    nodes.map((node) => node.id),
    group,
  );
  const stopNode = graph.subscribeNode(nodes[0]!.id, individual);
  graph.batchUpdate(() => {
    for (const node of nodes)
      graph.updateComponent(node.id, 'transform', { x: 20 });
  });
  expect(group).toHaveBeenCalledTimes(1);
  expect(individual).toHaveBeenCalledExactlyOnceWith(
    graph.getNode(nodes[0]!.id),
  );
  graph.updateComponent(extra.id, 'transform', { x: 20 });
  expect(group).toHaveBeenCalledTimes(1);
  graph.removeNode(nodes[0]!.id);
  expect(group).toHaveBeenCalledTimes(2);
  expect(individual).toHaveBeenLastCalledWith(undefined);
  stopGroup();
  stopNode();
  graph.updateComponent(nodes[1]!.id, 'transform', { x: 30 });
  expect(group).toHaveBeenCalledTimes(2);
  graph.destroy();
});

it('copies membership, contains failures and releases grouped listeners on destroy', () => {
  const graph = createStandaloneSceneGraph();
  const node = createNode('rect');
  graph.addNode(node);
  const ids = [node.id];
  const notified = vi.fn();
  const empty = vi.fn();
  graph.subscribeNodes(ids, notified);
  ids.length = 0;
  graph.subscribeNodes([], empty);
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  graph.subscribeNodes([node.id], () => {
    throw new Error('subscriber failure');
  });
  const survivor = vi.fn();
  graph.subscribeNodes([node.id], survivor);
  try {
    graph.updateComponent(node.id, 'transform', { x: 1 });
    expect(notified).toHaveBeenCalledTimes(1);
    expect(survivor).toHaveBeenCalledTimes(1);
    expect(empty).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalled();
  } finally {
    consoleError.mockRestore();
    graph.destroy();
  }
});
