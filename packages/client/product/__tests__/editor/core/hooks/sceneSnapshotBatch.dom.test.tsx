import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useOverlayOnlySceneNodes } from '@/features/editor/core/hooks/useEffectiveScene';
import {
  attachSceneGraph,
  useSceneNodes,
} from '@/features/editor/core/stores/scene';

it.each([
  ['committed', useSceneNodes],
  ['overlay-only', useOverlayOnlySceneNodes],
] as const)(
  'reads a %s snapshot a bounded number of times for a large transaction',
  async (_name, useNodes) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `snapshot-batch-${_name}`,
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const nodes = Array.from({ length: 400 }, () => createNode('rect'));
    graph.batchUpdate(() => {
      for (const node of nodes) graph.addNode(node);
    });
    const detach = attachSceneGraph(graph);
    setCurrentLocalScene(new LocalScene(graph));
    const ids = nodes.map((node) => node.id);
    const hook = renderHook(() => useNodes(ids));
    const read = vi.spyOn(graph, 'getNode');
    try {
      await act(async () => {
        graph.batchUpdate(() => {
          for (const id of ids)
            graph.updateComponent(id, 'transform', { x: 20 });
        });
      });
      // Every invalidation checks the complete useSyncExternalStore snapshot.
      // One per-id callback would multiply these reads by selection size.
      expect(read.mock.calls.length).toBeLessThan(10 * nodes.length);
      if (_name === 'committed') {
        expect(hook.result.current).toHaveLength(nodes.length);
        expect(
          hook.result.current.every(
            (node) => node.components.transform?.x === 20,
          ),
        ).toBe(true);
      } else {
        expect(hook.result.current).toEqual([]);
      }
      hook.unmount();
      read.mockClear();
      graph.updateComponent(ids[0]!, 'transform', { x: 30 });
      // The mutation itself reads its target; no full snapshot remains subscribed.
      expect(read.mock.calls.length).toBeLessThan(nodes.length);
    } finally {
      read.mockRestore();
      hook.unmount();
      setCurrentLocalScene(null);
      detach();
      await doc.destroy();
    }
  },
);
