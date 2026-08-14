import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import type { ComponentIndexReader, SceneGraph } from '@repo/engine/scene';
import type { CanvasStateProvider } from '@repo/renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attachCanvasAccessibility } from '@/features/editor/core/accessibility/attachCanvasAccessibility';
import { useCanvasAccessibilityStore } from '@/features/editor/core/accessibility/canvasAccessibilityStore';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

type Provider = Pick<
  CanvasStateProvider,
  | 'getViewport'
  | 'getSelection'
  | 'getEditingState'
  | 'getActiveTool'
  | 'getEditingPathId'
  | 'getComponentIndex'
  | 'getActivePageId'
  | 'subscribe'
> & {
  // The a11y controller needs an OBSERVABLE graph (`subscribeAll`); the standalone
  // `SceneGraph` this harness builds is one, so type it concretely.
  getGraph(): SceneGraph;
};

const EMPTY_COMPONENT_INDEX: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

describe('attachCanvasAccessibility', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useCanvasAccessibilityStore.setState({ enabled: false });
  });

  it('gates all graph/provider work and maintains exactly one live controller across toggles', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createTestNode('rect'), id: 'rect', name: 'Rectangle' });
    const subscribeToGraph = graph.subscribeAll.bind(graph);
    const graphUnsubscribe = vi.fn();
    const graphSubscribe = vi
      .spyOn(graph, 'subscribeAll')
      .mockImplementation((listener) => {
        const unsubscribe = subscribeToGraph(listener);
        return () => {
          graphUnsubscribe();
          unsubscribe();
        };
      });
    const providerUnsubscribe = vi.fn();
    const subscribe = vi.fn(() => providerUnsubscribe);
    const getGraph = vi.fn(() => graph);
    const emptySelection = createSceneSelection();
    const provider: Provider = {
      getGraph,
      getActivePageId: () => 'page',
      getComponentIndex: () => EMPTY_COMPONENT_INDEX,
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getSelection: () => ({
        targets: emptySelection.targets,
        primaryKey: emptySelection.primaryKey,
        hoveredTarget: null,
        dropTargetFrameId: null,
      }),
      getEditingState: () => ({
        nodeId: null,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      }),
      getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
      getEditingPathId: () => null,
      subscribe,
    };
    const host = document.createElement('div');

    const detach = attachCanvasAccessibility(host, provider);

    expect(host.querySelector('[data-canvas-accessibility-root]')).toBeNull();
    expect(getGraph).not.toHaveBeenCalled();
    expect(graphSubscribe).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();

    useCanvasAccessibilityStore.getState().setEnabled(true);
    expect(
      host.querySelectorAll('[data-canvas-accessibility-root]'),
    ).toHaveLength(1);
    expect(host.querySelectorAll('[data-node-id="rect"]')).toHaveLength(1);
    expect(graphSubscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);

    useCanvasAccessibilityStore.getState().setEnabled(true);
    expect(
      host.querySelectorAll('[data-canvas-accessibility-root]'),
    ).toHaveLength(1);
    expect(graphSubscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);

    useCanvasAccessibilityStore.getState().setEnabled(false);
    expect(host.querySelector('[data-canvas-accessibility-root]')).toBeNull();
    expect(providerUnsubscribe).toHaveBeenCalledTimes(1);
    expect(graphUnsubscribe).toHaveBeenCalledTimes(1);

    useCanvasAccessibilityStore.getState().setEnabled(true);
    expect(
      host.querySelectorAll('[data-canvas-accessibility-root]'),
    ).toHaveLength(1);
    expect(graphSubscribe).toHaveBeenCalledTimes(2);
    expect(subscribe).toHaveBeenCalledTimes(2);

    detach();
    detach();
    expect(host.querySelector('[data-canvas-accessibility-root]')).toBeNull();
    expect(providerUnsubscribe).toHaveBeenCalledTimes(2);
    expect(graphUnsubscribe).toHaveBeenCalledTimes(2);

    useCanvasAccessibilityStore.getState().setEnabled(false);
    useCanvasAccessibilityStore.getState().setEnabled(true);
    expect(host.querySelector('[data-canvas-accessibility-root]')).toBeNull();
    expect(subscribe).toHaveBeenCalledTimes(2);
  });
});
