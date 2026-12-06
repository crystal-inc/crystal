import { createNode } from '@repo/engine/nodes';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { expect, it, vi } from 'vitest';
import {
  setCurrentLocalScene,
  subscribeEffectiveSceneNode,
  subscribeEffectiveSceneNodes,
} from '@/features/editor/core/engine/currentLocalScene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';

function expectSingleNodeRebind(graph: SceneGraph, nodeId: string): void {
  const original = new LocalScene(graph);
  setCurrentLocalScene(original);
  const listener = vi.fn();
  const unsubscribe = subscribeEffectiveSceneNode(nodeId, listener);
  const initialX = graph.getNode(nodeId)!.components.transform.x;
  listener.mockClear();
  try {
    graph.updateComponent(nodeId, 'transform', { x: 20 });
    expect(listener).toHaveBeenCalledTimes(1);
    original.forOwner('preview').overrideNode(nodeId, { transform: { x: 30 } });
    expect(listener).toHaveBeenCalledTimes(2);

    const replacement = new LocalScene(graph);
    setCurrentLocalScene(replacement);
    expect(listener).toHaveBeenCalledTimes(3);
    original
      .forOwner('retired-preview')
      .overrideNode(nodeId, { transform: { x: 40 } });
    expect(listener).toHaveBeenCalledTimes(3);
    replacement
      .forOwner('current-preview')
      .overrideNode(nodeId, { transform: { x: 50 } });
    expect(listener).toHaveBeenCalledTimes(4);

    unsubscribe();
    replacement
      .forOwner('released-preview')
      .overrideNode(nodeId, { transform: { x: 60 } });
    expect(listener).toHaveBeenCalledTimes(4);
  } finally {
    unsubscribe();
    setCurrentLocalScene(null);
    graph.updateComponent(nodeId, 'transform', { x: initialX });
  }
}

it('invalidates single-node and batched readers and detaches them across scene and graph rebinds', async () => {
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
  let detachSecond: (() => void) | undefined;
  let unsubscribe: (() => void) | undefined;
  try {
    expectSingleNodeRebind(graph, nodes[0]!.id);
    const local = new LocalScene(graph);
    setCurrentLocalScene(local);
    const listener = vi.fn();
    unsubscribe = subscribeEffectiveSceneNodes(
      nodes.slice(0, 3).map((node) => node.id),
      listener,
    );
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
    unsubscribe?.();
    setCurrentLocalScene(null);
    detachSecond?.();
    detachFirst();
    await first.destroy();
    await second.destroy();
  }
});
