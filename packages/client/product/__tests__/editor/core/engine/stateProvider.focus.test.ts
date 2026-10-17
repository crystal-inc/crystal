import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import {
  mainCanvasViewState,
  type CanvasStateBinding,
} from '@/features/editor/core/engine/canvasStateBinding';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useFocusModeStore } from '@/features/focus-mode/core/stores/focusMode';

vi.mock('@/shared/stores/theme', () => ({
  useAppThemeStore: {
    getState: () => ({ theme: 'light' }),
    subscribe: () => () => {},
  },
}));

describe('CanvasStateProvider: focus mode', () => {
  let detach: () => void = () => {};

  beforeEach(async () => {
    useFocusModeStore.setState(useFocusModeStore.getInitialState(), true);
    const doc = await WorkspaceTesting.open({
      workspaceId: `focus-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    detach = attachSceneGraph(page.sceneGraph);
    page.sceneGraph.addNode({ ...createTestNode('frame'), id: 'f' });
  });

  afterEach(() => {
    detach();
    setCurrentDoc(null);
    useFocusModeStore.setState(useFocusModeStore.getInitialState(), true);
  });

  it('exposes the focused frame only while it is in this provider graph', () => {
    const provider = createStateProvider();
    expect(provider.getFocusFrameId?.()).toBeNull();
    useFocusModeStore.getState().enter('f');
    expect(provider.getFocusFrameId?.()).toBe('f');
    useFocusModeStore.getState().enter('not-on-this-page');
    expect(provider.getFocusFrameId?.()).toBeNull();
  });

  it('clears the focused frame as soon as it is removed from the graph', () => {
    const provider = createStateProvider();
    useFocusModeStore.getState().enter('f');
    provider.getGraph().removeNode('f');
    expect(provider.getFocusFrameId?.()).toBeNull();
  });

  it('wakes subscribers on enter and exit', () => {
    const provider = createStateProvider();
    const listener = vi.fn();
    const stop = provider.subscribe(listener);
    useFocusModeStore.getState().enter('f');
    useFocusModeStore.getState().exit();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });
});

describe('CanvasStateProvider: focus mode without a scene', () => {
  afterEach(() => {
    useFocusModeStore.setState(useFocusModeStore.getInitialState(), true);
  });

  it('reports no focused frame instead of throwing when no graph is bound', () => {
    const provider = createStateProvider();
    useFocusModeStore.getState().enter('f');
    expect(() => provider.getFocusFrameId?.()).not.toThrow();
    expect(provider.getFocusFrameId?.()).toBeNull();
  });

  it('reports no focused frame instead of throwing once its view binding is released', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `focus-released-${crypto.randomUUID()}`,
    });
    const controller = new AbortController();
    const binding: CanvasStateBinding = {
      document: doc,
      state: mainCanvasViewState,
      signal: controller.signal,
      isCurrent: () => !controller.signal.aborted,
      getGraph: () => {
        throw new Error('released view has no graph');
      },
      getPage: () => {
        throw new Error('released view has no page');
      },
    };
    const provider = createStateProvider(binding);
    useFocusModeStore.getState().enter('f');
    controller.abort();
    expect(() => provider.getFocusFrameId?.()).not.toThrow();
    expect(provider.getFocusFrameId?.()).toBeNull();
  });
});
