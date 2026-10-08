import { act, cleanup, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { Point } from '@repo/engine/geometry';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { useAgentCanvasGeometry } from '@/features/agent/canvas/useAgentCanvasGeometry';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

let doc: WorkspaceDoc;
let detach: (() => void) | undefined;

beforeEach(async () => {
  doc = await WorkspaceTesting.open({ workspaceId: `geometry-${crypto.randomUUID()}` });
  detach = attachSceneGraph(doc.getPages()[0]!.sceneGraph);
  useViewportStore.getState().setViewport({ x: 0, y: 0, scale: 1 });
  useCanvasViewportSizeStore.getState().setSize(1000, 1000);
  useCanvasViewportSizeStore.getState().setVisible(
    { x: 0, y: 0, width: 0, height: 0 },
    { x: 0, y: 0, width: 0, height: 0 },
  );
});

afterEach(async () => {
  cleanup();
  setCurrentLocalScene(null);
  detach?.();
  await doc.destroy();
  vi.restoreAllMocks();
});

function seed() {
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.addNode({
    ...createNode('frame', { transform: { x: 100, y: 200 } }),
    id: 'parent',
  });
  graph.addNode({
    ...createNode('frame', { transform: { x: 300, y: 400 } }),
    id: 'other-parent',
  });
  graph.addNode({
    ...createNode('rect', { transform: { x: 10, y: 20, width: 30, height: 40 } }),
    id: 'child',
  }, 'parent');
  return graph;
}

describe('useAgentCanvasGeometry', () => {
  it('refreshes after ancestor, camera and local-preview transforms', async () => {
    const graph = seed();
    const { result } = renderHook(() => useAgentCanvasGeometry(['child']));
    expect(result.current[0]).toMatchObject({ left: 110, top: 220, width: 30, height: 40 });

    await act(async () => graph.updateComponent('parent', 'transform', { x: 120 }));
    expect(result.current[0]?.left).toBe(130);
    act(() => useViewportStore.getState().setViewport({ x: 5, y: 7, scale: 2 }));
    expect(result.current[0]).toMatchObject({ left: 265, top: 447, width: 60, height: 80 });

    const local = new LocalScene(graph);
    act(() => setCurrentLocalScene(local));
    const owner = local.forOwner(Symbol('gesture'));
    act(() => owner.overrideNode('parent', { transform: { x: 140 } }));
    expect(result.current[0]?.left).toBe(305);
    act(() => owner.clear());
    expect(result.current[0]?.left).toBe(265);
  });

  it('resolves a missing realtime target on its first node notification', async () => {
    const graph = seed();
    const { result } = renderHook(() => useAgentCanvasGeometry(['arriving']));
    expect(result.current).toEqual([]);
    await act(async () => graph.addNode({
      ...createNode('rect', { transform: { x: 30, y: 40 } }),
      id: 'arriving',
    }, 'parent'));
    expect(result.current[0]).toMatchObject({ nodeId: 'arriving', left: 130, top: 240 });
    await act(async () => graph.updateComponent('parent', 'transform', { x: 200 }));
    expect(result.current[0]?.left).toBe(230);
  });

  it('rebinds ancestry after reparenting and ignores the former ancestor', async () => {
    const graph = seed();
    const { result } = renderHook(() => useAgentCanvasGeometry(['child']));
    await act(async () => graph.moveNode('child', 'other-parent'));
    expect(result.current[0]).toMatchObject({ left: 310, top: 420 });
    await act(async () => graph.updateComponent('other-parent', 'transform', { x: 330 }));
    expect(result.current[0]?.left).toBe(340);

    const previous = result.current;
    await act(async () => graph.updateComponent('parent', 'transform', { x: 500 }));
    expect(result.current).toBe(previous);
  });

  it('follows ancestor visibility and the canvas visible rect', async () => {
    const graph = seed();
    const { result } = renderHook(() => useAgentCanvasGeometry(['child']));
    await act(async () => graph.updateComponent('parent', 'appearance', { visible: false }));
    expect(result.current).toEqual([]);
    await act(async () => graph.updateComponent('parent', 'appearance', { visible: true }));
    expect(result.current).toHaveLength(1);

    const visible = { x: 400, y: 400, width: 100, height: 100 };
    act(() => useCanvasViewportSizeStore.getState().setVisible(visible, visible));
    expect(result.current).toEqual([]);
    act(() => useViewportStore.getState().setViewport({ x: 300, y: 200 }));
    expect(result.current).toHaveLength(1);
  });

  it('only resolves targets in the active page graph and clears on target removal', async () => {
    const graph = seed();
    const oldLocal = new LocalScene(graph);
    setCurrentLocalScene(oldLocal);
    oldLocal.forOwner('preview').overrideNode('child', { transform: { x: 50 } });
    const pageId = doc.addPage('Second');
    const second = doc.getPages().find((page) => page.id === pageId)!;
    second.sceneGraph.addNode({ ...createNode('rect'), id: 'second' });
    const { result } = renderHook(() => useAgentCanvasGeometry(['child', 'second']));
    expect(result.current.map(({ nodeId }) => nodeId)).toEqual(['child']);

    act(() => { detach?.(); detach = attachSceneGraph(second.sceneGraph); });
    expect(result.current.map(({ nodeId }) => nodeId)).toEqual(['second']);
    await act(async () => graph.updateComponent('parent', 'transform', { x: 500 }));
    expect(result.current.map(({ nodeId }) => nodeId)).toEqual(['second']);
    await act(async () => second.sceneGraph.removeNode('second'));
    expect(result.current).toEqual([]);
  });

  it('drops prior targets and releases every geometry subscription on unmount', async () => {
    const graph = seed();
    const local = new LocalScene(graph);
    setCurrentLocalScene(local);
    const unsubscribeNode: (() => void)[] = [];
    const original = graph.subscribeNode.bind(graph);
    vi.spyOn(graph, 'subscribeNode').mockImplementation((id, callback) => {
      const unsubscribe = vi.fn(original(id, callback));
      unsubscribeNode.push(unsubscribe);
      return unsubscribe;
    });
    const subscribeLocal = local.subscribe.bind(local);
    vi.spyOn(local, 'subscribe').mockImplementation((callback) => {
      const unsubscribe = vi.fn(subscribeLocal(callback));
      unsubscribeNode.push(unsubscribe);
      return unsubscribe;
    });
    const { result, rerender, unmount } = renderHook(
      ({ ids }) => useAgentCanvasGeometry(ids),
      { initialProps: { ids: ['child'] }, wrapper: StrictMode },
    );
    rerender({ ids: ['other-parent'] });
    expect(result.current.map(({ nodeId }) => nodeId)).toEqual(['other-parent']);
    const previous = result.current;
    await act(async () => graph.updateComponent('child', 'transform', { x: 80 }));
    expect(result.current).toBe(previous);
    unmount();
    expect(unsubscribeNode.length).toBeGreaterThan(0);
    for (const unsubscribe of unsubscribeNode) expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('rebinds ancestors after a local preview reparent and resumes the committed hierarchy on release', () => {
    const graph = seed();
    const local = new LocalScene(graph);
    setCurrentLocalScene(local);
    const owner = local.forOwner('drag');
    const { result } = renderHook(() => useAgentCanvasGeometry(['child']));

    act(() => owner.reparent('child', 'other-parent'));
    expect(result.current[0]).toMatchObject({ left: 310, top: 420 });
    act(() => owner.overrideNode('other-parent', { transform: { x: 320 } }));
    expect(result.current[0]?.left).toBe(330);
    act(() => owner.clear());
    expect(result.current[0]).toMatchObject({ left: 110, top: 220 });
    act(() => local.forOwner('next-drag').overrideNode('parent', { transform: { x: 120 } }));
    expect(result.current[0]?.left).toBe(130);
  });

  it('does not render for unrelated scene mutations', async () => {
    const graph = seed();
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useAgentCanvasGeometry(['child']);
    });
    const previousRenders = renders;
    const previous = result.current;
    await act(async () => graph.updateComponent('other-parent', 'transform', { x: 320 }));
    expect(renders).toBe(previousRenders);
    expect(result.current).toBe(previous);
  });

  it('retains the last world outline after deletion and follows pan/zoom until teardown', async () => {
    const graph = seed();
    const unsubscribes: (() => void)[] = [];
    const subscribeNode = graph.subscribeNode.bind(graph);
    vi.spyOn(graph, 'subscribeNode').mockImplementation((id, callback) => {
      const unsubscribe = vi.fn(subscribeNode(id, callback));
      unsubscribes.push(unsubscribe);
      return unsubscribe;
    });
    const { result, unmount } = renderHook(() => useAgentCanvasGeometry(['child'], { retainMissing: true }));
    await act(async () => graph.updateComponent('parent', 'transform', { x: 120 }));
    await act(async () => graph.removeNode('child'));
    expect(result.current[0]).toMatchObject({ nodeId: 'child', left: 130, top: 220, width: 30, height: 40 });

    act(() => useViewportStore.getState().setViewport({ x: 5, y: 7, scale: 2 }));
    expect(result.current[0]).toMatchObject({ left: 265, top: 447, width: 60, height: 80 });
    act(() => useViewportStore.getState().setViewport({ x: 2000 }));
    expect(result.current).toEqual([]);
    act(() => useViewportStore.getState().setViewport({ x: 5 }));
    expect(result.current[0]?.left).toBe(265);
    unmount();
    for (const unsubscribe of unsubscribes) expect(unsubscribe).toHaveBeenCalledOnce();

    const remounted = renderHook(() => useAgentCanvasGeometry(['child'], { retainMissing: true }));
    expect(remounted.result.current).toEqual([]);
  });

  it('never invents a retained outline and drops retained corners when targets expire or the page changes', async () => {
    const graph = seed();
    const { result, rerender } = renderHook(
      ({ ids }) => useAgentCanvasGeometry(ids, { retainMissing: true }),
      { initialProps: { ids: ['child', 'other-parent', 'never-existed'] } },
    );
    expect(result.current.map(({ nodeId }) => nodeId)).toEqual(['child', 'other-parent']);
    await act(async () => graph.removeNode('child'));
    expect(result.current.map(({ nodeId }) => nodeId)).toEqual(['child', 'other-parent']);
    rerender({ ids: [] });
    expect(result.current).toEqual([]);
    rerender({ ids: ['child'] });
    expect(result.current).toEqual([]);

    await act(async () => graph.addNode({ ...createNode('rect'), id: 'child' }));
    await act(async () => graph.removeNode('child'));
    expect(result.current).toHaveLength(1);
    const secondId = doc.addPage('Second');
    const second = doc.getPages().find((page) => page.id === secondId)!;
    act(() => { detach?.(); detach = attachSceneGraph(second.sceneGraph); });
    expect(result.current).toEqual([]);
    act(() => { detach?.(); detach = attachSceneGraph(graph); });
    expect(result.current).toEqual([]);
  });

  it('preserves ancestor pruning after deleting a targeted frame and its children', async () => {
    const graph = seed();
    const { result } = renderHook(() => useAgentCanvasGeometry(['child', 'parent'], { retainMissing: true }));
    expect(result.current.map(({ nodeId }) => nodeId)).toEqual(['parent']);
    await act(async () => graph.removeNode('parent'));
    expect(result.current.map(({ nodeId }) => nodeId)).toEqual(['parent']);
  });

  it('does not retain an outline whose ancestor became hidden before deletion', async () => {
    const graph = seed();
    const { result } = renderHook(() => useAgentCanvasGeometry(['child'], { retainMissing: true }));
    await act(async () => graph.updateComponent('parent', 'appearance', { visible: false }));
    expect(result.current).toEqual([]);
    await act(async () => graph.removeNode('child'));
    expect(result.current).toEqual([]);
  });

  it('projects authoritative world corners when removal realtime arrives before target metadata', () => {
    const initialProps: { removedGeometry?: readonly { nodeId: string; points: readonly Point[] }[] } = {};
    const { result, rerender } = renderHook(
      ({ removedGeometry }) => useAgentCanvasGeometry(['gone'], { retainMissing: true, removedGeometry }),
      { initialProps },
    );
    expect(result.current).toEqual([]);
    rerender({ removedGeometry: [{ nodeId: 'gone', points: [
      { x: 100, y: 200 }, { x: 120, y: 200 }, { x: 120, y: 210 }, { x: 100, y: 210 },
    ] }] });
    expect(result.current[0]).toMatchObject({ nodeId: 'gone', left: 100, top: 200, width: 20, height: 10 });
    act(() => useViewportStore.getState().setViewport({ x: 5, y: 7, scale: 2 }));
    expect(result.current[0]).toMatchObject({ left: 205, top: 407, width: 40, height: 20 });
    rerender({ removedGeometry: [] });
    expect(result.current).toEqual([]);
  });

  it('prefers live geometry to authoritative anchors and never revives a hidden existing target', async () => {
    const graph = seed();
    const removedGeometry = [{ nodeId: 'child', points: [
      { x: 500, y: 500 }, { x: 520, y: 500 }, { x: 520, y: 510 }, { x: 500, y: 510 },
    ] }];
    const { result } = renderHook(() => useAgentCanvasGeometry(['child'], { retainMissing: true, removedGeometry }));
    expect(result.current[0]).toMatchObject({ left: 110, top: 220, width: 30, height: 40 });
    await act(async () => graph.updateComponent('parent', 'appearance', { visible: false }));
    expect(result.current).toEqual([]);
    await act(async () => graph.removeNode('child'));
    expect(result.current).toEqual([]);
  });

  it('does not carry authoritative anchors into another page or after returning', () => {
    const graph = seed();
    const removedGeometry = [{ nodeId: 'gone', points: [
      { x: 100, y: 200 }, { x: 120, y: 200 }, { x: 120, y: 210 }, { x: 100, y: 210 },
    ] }];
    const { result } = renderHook(() => useAgentCanvasGeometry(['gone'], { retainMissing: true, removedGeometry }));
    expect(result.current).toHaveLength(1);
    const secondId = doc.addPage('Second');
    const second = doc.getPages().find((page) => page.id === secondId)!;
    act(() => { detach?.(); detach = attachSceneGraph(second.sceneGraph); });
    expect(result.current).toEqual([]);
    act(() => { detach?.(); detach = attachSceneGraph(graph); });
    expect(result.current).toEqual([]);
  });
});
