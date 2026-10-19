import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nodeSceneTarget, nodeSceneTargets } from '@repo/engine/scene';
import {
  createSelectionStore,
  useSelectionStore,
} from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  createSceneStore,
} from '@/features/editor/core/stores/scene';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { openSelectionInFocus } from '@/features/editor/core/operations/interactive/openSelectionInFocus';
import { useFocusModeStore } from '@/features/focus-mode/core/stores/focusMode';
import { openEditorDoc } from '../../../../_editorDoc';

let cleanup: () => void = () => {};

beforeEach(async () => {
  useFocusModeStore.setState(useFocusModeStore.getInitialState(), true);
  const opened = await openEditorDoc('focus-open');
  cleanup = opened.cleanup;
  const { graph } = opened;
  graph.addNode({ ...createTestNode('frame'), id: 'page' });
  graph.addNode({ ...createTestNode('frame'), id: 'card' }, 'page');
  graph.addNode({ ...createTestNode('text'), id: 'label' }, 'card');
  graph.addNode({ ...createTestNode('frame'), id: 'other' });
  useSelectionStore.getState().setSelection([nodeSceneTarget('label')]);
});

afterEach(() => {
  cleanup();
  useSelectionStore.getState().clearSelection();
  useFocusModeStore.setState(useFocusModeStore.getInitialState(), true);
});

describe('openSelectionInFocus', () => {
  it('enters Focus on the top-level frame and selects it', () => {
    expect(openSelectionInFocus()).toBe(true);
    expect(useFocusModeStore.getState().frameId).toBe('page');
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['page']);
  });

  it('leaves the camera where it was', () => {
    const camera = () => {
      const { x, y, scale } = useViewportStore.getState();
      return { x, y, scale };
    };
    useViewportStore.getState().setViewport({ x: 37, y: -12, scale: 2 });
    const before = camera();
    openSelectionInFocus();
    expect(camera()).toEqual(before);
  });

  it('does nothing for a two-root selection', () => {
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets(['page', 'other']));
    expect(openSelectionInFocus()).toBe(false);
    expect(useFocusModeStore.getState().frameId).toBeNull();
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['page', 'other']);
  });

  it("reads a non-main view's own selection and graph", () => {
    const viewGraph = createStandaloneSceneGraph();
    viewGraph.addNode({ ...createTestNode('frame'), id: 'view-root' });
    viewGraph.addNode(
      { ...createTestNode('rect'), id: 'view-leaf' },
      'view-root',
    );
    const scene = createSceneStore();
    const detachView = attachSceneGraph(viewGraph, scene);
    const selection = createSelectionStore(
      () => scene.getState().graph,
      undefined,
      scene,
    );
    selection.getState().setSelection([nodeSceneTarget('view-leaf')]);
    const canvas = {
      binding: { state: { ...mainCanvasViewState, scene, selection } },
    } as unknown as CanvasSession;

    expect(openSelectionInFocus(canvas)).toBe(true);
    expect(useFocusModeStore.getState().frameId).toBe('view-root');
    expect([...sceneSelectionNodeIds(selection.getState().selection)]).toEqual([
      'view-root',
    ]);
    // The main view's selection is untouched.
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['label']);
    detachView();
  });
});
