import { StrictMode, type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import {
  LocalScene,
  nodeSceneTarget,
  type SceneGraph,
} from '@repo/engine/scene';
import { useSceneNodesFromGraph } from '@/features/editor/core/hooks/sceneNodeSubscriptions';
import { useOverlayOnlySceneNodes } from '@/features/editor/core/hooks/useEffectiveScene';
import {
  attachSceneGraph,
  getSceneGraphAttachmentToken,
} from '@/features/editor/core/stores/scene';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';

const documents: WorkspaceDoc[] = [];
const releases: (() => void)[] = [];
afterEach(async () => {
  setCurrentLocalScene(null);
  for (const release of releases.splice(0)) release();
  for (const doc of documents.splice(0)) await doc.destroy();
});
const Strict = ({ children }: { children: ReactNode }) => (
  <StrictMode>{children}</StrictMode>
);

it('keeps a stable committed snapshot through StrictMode replay, graph/ids changes and remount', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'snapshot-graphs' });
  documents.push(doc);
  const main = doc.getPages()[0]!.sceneGraph;
  const side = doc.getPage(doc.addPage('Other'))!.sceneGraph;
  for (const [graph, name] of [
    [main, 'Main'],
    [side, 'Side'],
  ] as const) {
    const node = createNode('rect');
    node.id = 'same-id';
    node.name = name;
    graph.addNode(node);
  }
  const initialProps: { graph: SceneGraph | null; ids: string[] } = {
    graph: main,
    ids: ['same-id'],
  };
  let renders = 0;
  const hook = renderHook(
    ({ graph, ids }: { graph: SceneGraph | null; ids: string[] }) => {
      renders++;
      return useSceneNodesFromGraph(graph, ids);
    },
    { initialProps, wrapper: Strict },
  );
  const first = hook.result.current;
  hook.rerender({ graph: main, ids: ['same-id'] });
  expect(hook.result.current).toBe(first);
  act(() => main.addNode(createNode('rect')));
  expect(hook.result.current).toBe(first);
  hook.rerender({ graph: side, ids: ['same-id'] });
  expect(hook.result.current[0]?.name).toBe('Side');
  expect(hook.result.current).not.toBe(first);
  hook.rerender({ graph: side, ids: ['missing'] });
  expect(hook.result.current).toEqual([]);
  hook.rerender({ graph: null, ids: ['same-id'] });
  expect(hook.result.current).toEqual([]);
  hook.unmount();
  const before = renders;
  act(() => main.updateNode('same-id', { name: 'After teardown' }));
  expect(renders).toBe(before);
  const remounted = renderHook(
    () => useSceneNodesFromGraph(main, ['same-id']),
    { wrapper: Strict },
  );
  expect(remounted.result.current[0]?.name).toBe('After teardown');
  remounted.unmount();
});

it('keeps overlay snapshots stable and reconnects their real source across publication and teardown', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'snapshot-overlays' });
  documents.push(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  releases.push(attachSceneGraph(graph));
  const firstScene = new LocalScene(graph);
  const secondScene = new LocalScene(graph);
  for (const [scene, name] of [
    [firstScene, 'First ghost'],
    [secondScene, 'Second ghost'],
  ] as const) {
    const ghost = createNode('rect');
    ghost.id = 'ghost';
    ghost.name = name;
    scene.forOwner(Symbol(name)).addGhost(ghost, null);
  }
  setCurrentLocalScene(firstScene);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StrictMode>
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    </StrictMode>
  );
  let renders = 0;
  const hook = renderHook(
    ({ ids }) => {
      renders++;
      return useOverlayOnlySceneNodes(ids);
    },
    { initialProps: { ids: ['ghost'] }, wrapper },
  );
  const first = hook.result.current;
  hook.rerender({ ids: ['ghost'] });
  expect(hook.result.current).toBe(first);
  act(() => setCurrentLocalScene(secondScene));
  expect(hook.result.current[0]?.name).toBe('Second ghost');
  expect(hook.result.current).not.toBe(first);
  act(() => graph.addNode({ ...createNode('rect'), id: 'ghost' }));
  expect(hook.result.current).toEqual([]);
  hook.rerender({ ids: [] });
  expect(hook.result.current).toEqual([]);
  hook.unmount();
  const before = renders;
  act(() => setCurrentLocalScene(firstScene));
  expect(renders).toBe(before);
  const remounted = renderHook(() => useOverlayOnlySceneNodes(['ghost']), {
    wrapper,
  });
  expect(remounted.result.current).toEqual([]);
  remounted.unmount();
});

it('keeps another view pending when a side selection is rebound or closed before completion', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'selection-view-lifetimes',
  });
  const page = doc.getPages()[0]!;
  const first = createNode('rect');
  const second = createNode('rect');
  page.sceneGraph.addNode(first);
  page.sceneGraph.addNode(second);
  const createView = (viewId: string) =>
    createPageCanvasSession(
      doc,
      page,
      { viewId, paneId: 'side', resource: { kind: 'canvas', key: doc.id } },
      () => true,
    );
  const side = createView('side');
  const peer = createView('peer');
  const sideScene = side.session.binding.state.scene;
  const sideSelection = side.session.binding.state.selection;
  const peerSelection = peer.session.binding.state.selection;
  let releaseSide = side.attach();
  const releasePeer = peer.attach();
  const subscribeToSide = sideScene.subscribe.bind(sideScene);
  const stopSideSubscriptions = vi.fn();
  const sideSubscriptions = vi
    .spyOn(sideScene, 'subscribe')
    .mockImplementation((listener) => {
      const stop = subscribeToSide(listener);
      return () => {
        stopSideSubscriptions();
        stop();
      };
    });
  let releaseReplacement = () => {};
  try {
    const retired = sideSelection.getState().beginSelectionInteraction();
    const pendingPeer = peerSelection.getState().beginSelectionInteraction();
    sideSelection
      .getState()
      .setSelection([nodeSceneTarget(first.id)], 'preview');
    peerSelection
      .getState()
      .setSelection([nodeSceneTarget(first.id)], 'preview');
    expect(sideSelection.getState().hasPendingSelectionInteraction()).toBe(
      true,
    );
    expect(peerSelection.getState().hasPendingSelectionInteraction()).toBe(
      true,
    );
    releaseReplacement = side.attach();
    const replacementOwner = getSceneGraphAttachmentToken(sideScene);
    expect(retired.isCurrent?.()).toBe(false);
    expect(stopSideSubscriptions).toHaveBeenCalledOnce();
    expect(sideSelection.getState().hasPendingSelectionInteraction()).toBe(
      false,
    );
    expect(pendingPeer.isCurrent?.()).toBe(true);
    const pendingSide = sideSelection.getState().beginSelectionInteraction();
    sideSelection
      .getState()
      .setSelection([nodeSceneTarget(second.id)], 'preview');
    releaseSide();
    releaseSide = () => {};
    expect(getSceneGraphAttachmentToken(sideScene)).toBe(replacementOwner);
    retired(true);
    expect(sideSelection.getState().selectionCommitVersion).toBe(0);
    expect(pendingSide.isCurrent?.()).toBe(true);
    side.close();
    expect(sideSelection.getState().hasPendingSelectionInteraction()).toBe(
      false,
    );
    expect(pendingSide.isCurrent?.()).toBe(false);
    expect(sideSubscriptions).toHaveBeenCalledTimes(2);
    expect(stopSideSubscriptions).toHaveBeenCalledTimes(2);
    pendingSide(true);
    expect(sideSelection.getState().selectionCommitVersion).toBe(0);
    expect(pendingPeer.isCurrent?.()).toBe(true);
    pendingPeer(true);
    expect(peerSelection.getState().selectionCommitVersion).toBe(1);
    expect(peerSelection.getState().hasPendingSelectionInteraction()).toBe(
      false,
    );
  } finally {
    releaseSide();
    releaseReplacement();
    releasePeer();
    side.close();
    peer.close();
    sideSubscriptions.mockRestore();
    await doc.destroy();
  }
});
