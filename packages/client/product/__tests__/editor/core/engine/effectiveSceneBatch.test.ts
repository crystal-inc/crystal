import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { expect, it, vi } from 'vitest';
import {
  setCurrentLocalScene,
  subscribeEffectiveSceneNodes,
} from '@/features/editor/core/engine/currentLocalScene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';

it('notifies a multi-node reader once per canonical or overlay batch and detaches across rebinds', async () => {
  const first = await WorkspaceTesting.open({
    workspaceId: 'effective-batch-first',
  });
  const second = await WorkspaceTesting.open({
    workspaceId: 'effective-batch-second',
  });
  const graph = first.getPages()[0]!.sceneGraph;
  const next = second.getPages()[0]!.sceneGraph;
  const nodes = Array.from({ length: 4 }, (_, i) => {
    const node = createNode('rect');
    node.id = `batch-${i}`;
    return node;
  });
  graph.batchUpdate(() => {
    for (const node of nodes) graph.addNode(node);
  });
  next.batchUpdate(() => {
    for (const node of nodes) next.addNode(node);
  });
  const detachFirst = attachSceneGraph(graph);
  const local = new LocalScene(graph);
  setCurrentLocalScene(local);
  const listener = vi.fn();
  const unsubscribe = subscribeEffectiveSceneNodes(
    nodes.slice(0, 3).map((node) => node.id),
    listener,
  );
  let detachSecond: (() => void) | undefined;
  try {
    graph.batchUpdate(() => {
      for (const node of nodes)
        graph.updateComponent(node.id, 'transform', { x: 5 });
    });
    expect(listener).toHaveBeenCalledTimes(1);
    graph.updateComponent(nodes[3]!.id, 'transform', { x: 8 });
    expect(listener).toHaveBeenCalledTimes(1);
    const owner = local.forOwner('batch-test');
    owner.batch(() => {
      for (const node of nodes)
        owner.overrideNode(node.id, { transform: { x: 10 } });
    });
    expect(listener).toHaveBeenCalledTimes(2);
    owner.clear();
    expect(listener).toHaveBeenCalledTimes(3);
    graph.removeNode(nodes[0]!.id);
    expect(listener).toHaveBeenCalledTimes(4);
    const nextLocal = new LocalScene(next);
    setCurrentLocalScene(nextLocal);
    detachSecond = attachSceneGraph(next);
    listener.mockClear();
    graph.updateComponent(nodes[1]!.id, 'transform', { x: 11 });
    local
      .forOwner('old-after-rebind')
      .overrideNode(nodes[1]!.id, { transform: { x: 11 } });
    expect(listener).not.toHaveBeenCalled();
    next.batchUpdate(() => {
      for (const node of nodes)
        next.updateComponent(node.id, 'transform', { x: 12 });
    });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    next.updateComponent(nodes[1]!.id, 'transform', { x: 13 });
    setCurrentLocalScene(null);
    expect(listener).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
    setCurrentLocalScene(null);
    detachSecond?.();
    detachFirst();
    await first.destroy();
    await second.destroy();
  }
});
