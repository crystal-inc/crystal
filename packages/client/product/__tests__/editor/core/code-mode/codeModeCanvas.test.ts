import { createSceneStore } from '@/features/editor/core/stores/scene';
import { createSelectionStore } from '@/features/editor/core/stores/selection';
import { expect, it, vi } from 'vitest';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import { createViewportStore } from '@/features/editor/core/stores/viewport';
import { createCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { createCodeModePresentation } from '@/features/editor/core/code-mode/codeModePresentation';
import {
  connectCodeModeCanvas,
  codeModeCanvasVisibility,
} from '@/features/editor/core/code-mode/codeModeCanvas';

it('routes commands away from the editable canvas in Code and restores its camera on exit', async () => {
  const owner = createCodeModePresentation();
  owner.setBounds({
    application: { x: 0, y: 0, width: 1200, height: 800 },
    preview: { x: 400, y: 60, width: 780, height: 720 },
  });
  const viewport = createViewportStore();
  viewport.getState().setViewport({ x: 100, y: 50, scale: 2 });
  const viewportSize = createCanvasViewportSizeStore();
  viewportSize
    .getState()
    .setVisible(
      { x: 400, y: 60, width: 780, height: 720 },
      { x: 400, y: 60, width: 780, height: 720 },
    );
  const space = createEditorSpace();
  let edits = 0;
  const unregister = space.register({
    descriptor: {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'doc' },
    },
    signal: new AbortController().signal,
    commands: {
      undo: async () => {
        edits++;
      },
    },
    release() {},
  });
  const release = connectCodeModeCanvas(
    owner,
    {
      viewport,
      viewportSize,
      selection: createSelectionStore(),
      scene: createSceneStore(),
    },
    space,
    () => true,
  );
  owner.setMode('code');
  expect(viewport.getState().scale).toBeLessThan(2);
  await space.history.undo();
  expect(edits).toBe(0);
  space.focus('main-canvas');
  expect(space.getFocusedViewId()).not.toBe('main-canvas');
  viewport.getState().setViewport({ x: -99 });
  owner.setMode('design');
  expect(viewport.getState()).toMatchObject({ x: 100, y: 50, scale: 2 });
  expect(space.getFocusedViewId()).toBe('main-canvas');
  release();
  unregister();
});

it('does not steal Design focus when connected before the main view registers', () => {
  const owner = createCodeModePresentation();
  const space = createEditorSpace();
  const viewport = createViewportStore();
  const viewportSize = createCanvasViewportSizeStore();
  const release = connectCodeModeCanvas(
    owner,
    {
      viewport,
      viewportSize,
      selection: createSelectionStore(),
      scene: createSceneStore(),
    },
    space,
    () => true,
  );
  expect(space.getFocusedViewId()).toBeNull();
  const unregister = space.register({
    descriptor: {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'doc' },
    },
    signal: new AbortController().signal,
    commands: {},
    release() {},
  });
  expect(space.getFocusedViewId()).toBe('main-canvas');
  release();
  unregister();
});

it('does not restore a retired document camera over its replacement', () => {
  const owner = createCodeModePresentation();
  owner.setBounds({
    application: { x: 0, y: 0, width: 1200, height: 800 },
    preview: { x: 400, y: 60, width: 780, height: 720 },
  });
  const viewport = createViewportStore();
  const viewportSize = createCanvasViewportSizeStore();
  viewport.getState().setViewport({ x: 100, y: 50, scale: 2 });
  let current = true;
  const release = connectCodeModeCanvas(
    owner,
    {
      viewport,
      viewportSize,
      selection: createSelectionStore(),
      scene: createSceneStore(),
    },
    createEditorSpace(),
    () => current,
  );
  owner.setMode('code');
  current = false;
  viewport.getState().setViewport({ x: 20, y: 30, scale: 1 });
  release();
  expect(viewport.getState()).toMatchObject({ x: 20, y: 30, scale: 1 });
});

it('keeps the main renderer visible in Code while preserving a side-maximized Design layout', () => {
  const owner = createCodeModePresentation();
  const layoutSnapshot = { maximizedPaneId: 'side' };
  const layout = {
    getSnapshot: () => layoutSnapshot,
    subscribe: () => () => {},
  };
  const main = codeModeCanvasVisibility(layout, 'main', owner);
  const side = codeModeCanvasVisibility(layout, 'side', owner);
  const notify = vi.fn();
  const stop = main.subscribe(notify);
  expect(main.isVisible()).toBe(false);
  owner.setMode('code');
  expect(main.isVisible()).toBe(true);
  expect(side.isVisible()).toBe(true);
  expect(layout.getSnapshot()).toBe(layoutSnapshot);
  owner.setMode('design');
  expect(main.isVisible()).toBe(false);
  expect(layout.getSnapshot()).toBe(layoutSnapshot);
  expect(notify).toHaveBeenCalledTimes(2);
  stop();
  owner.setMode('code');
  expect(notify).toHaveBeenCalledTimes(2);
});

it('owns native preview selection through scene removal, page replacement and Design return', async () => {
  const { createStandaloneSceneGraph, createTestNode } =
    await import('@repo/engine/testing');
  const { nodeSceneTarget } = await import('@repo/engine/scene');
  const { getCanvasViewPresentation } =
    await import('@/features/editor/core/engine/canvasViewPresentation');
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('rect'), id: 'selected' });
  const scene = createSceneStore();
  scene.setState({ graph, structuralVersion: graph.getStructuralVersion() });
  const selection = createSelectionStore(
    () => scene.getState().graph,
    () => {},
    scene,
  );
  selection.getState().select(nodeSceneTarget('selected'));
  const original = selection.getState().selection;
  const owner = createCodeModePresentation();
  const release = connectCodeModeCanvas(
    owner,
    {
      scene,
      selection,
      viewport: createViewportStore(),
      viewportSize: createCanvasViewportSizeStore(),
    },
    createEditorSpace(),
    () => true,
  );
  try {
    owner.setMode('code');
    const preview = getCanvasViewPresentation(selection)!.selection;
    preview.getState().select(nodeSceneTarget('selected'));
    graph.removeNode('selected');
    scene.setState({ structuralVersion: graph.getStructuralVersion() });
    expect(preview.getState().selection.targets.size).toBe(0);
    graph.addNode({ ...createTestNode('rect'), id: 'other' });
    preview.getState().select(nodeSceneTarget('other'));
    preview.getState().setHovered(nodeSceneTarget('other'));
    scene.setState({ graph: createStandaloneSceneGraph() });
    expect(preview.getState().selection.targets.size).toBe(0);
    expect(preview.getState().hoveredTarget).toBeNull();
    owner.setMode('design');
    expect(getCanvasViewPresentation(selection)).toBeUndefined();
    expect(selection.getState().selection).toBe(original);
  } finally {
    release();
  }
});
