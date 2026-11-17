import { createSceneStore } from '@/features/editor/core/stores/scene';
import { createSelectionStore } from '@/features/editor/core/stores/selection';
import { expect, it, vi } from 'vitest';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import { createViewportStore } from '@/features/editor/core/stores/viewport';
import { createCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  CODE_PROJECT_TAB,
  createCodeModePresentation,
} from '@/features/editor/core/code-mode/codeModePresentation';
import {
  connectCodeModeCanvas,
  codeModeCanvasVisibility,
} from '@/features/editor/core/code-mode/codeModeCanvas';

it('permits ordinary nested selection in Code and restores the previous Design selection', () => {
  const graph = createStandaloneSceneGraph();
  const frame = createTestNode('frame');
  const modal = createTestNode('frame');
  const rectangle = createTestNode('rect');
  graph.addNode(frame);
  graph.addNode(modal, frame.id);
  graph.addNode(rectangle, modal.id);
  const scene = createSceneStore();
  scene.setState({ graph });
  const selection = createSelectionStore(
    () => graph,
    () => {},
    scene,
  );
  const owner = createCodeModePresentation();
  const release = connectCodeModeCanvas(
    owner,
    {
      selection,
      scene,
      viewport: createViewportStore(),
      viewportSize: createCanvasViewportSizeStore(),
    },
    createEditorSpace(),
    () => true,
  );
  const current = selection.getState;
  const targets = () => [...current().selection.targets.values()];
  try {
    current().select(nodeSceneTarget(frame.id));
    owner.setMode('code');
    expect(targets()).toEqual([nodeSceneTarget(frame.id)]);
    current().select(nodeSceneTarget(modal.id));
    expect(targets()).toEqual([nodeSceneTarget(modal.id)]);
    owner.setMode('design');
    expect(targets()).toEqual([nodeSceneTarget(frame.id)]);
    current().select(nodeSceneTarget(rectangle.id));
    expect(targets()).toEqual([nodeSceneTarget(rectangle.id)]);
  } finally {
    release();
  }
});

it('routes commands to the full canvas in Code, blocks its miniature and restores the Design camera', async () => {
  const owner = createCodeModePresentation();
  owner.setMode('code');
  owner.selectView(CODE_PROJECT_TAB);
  owner.setMode('design');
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
  const endTextEditing = vi.fn();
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
    endTextEditing,
  );
  owner.setMode('code');
  expect(viewport.getState().scale).toBe(2);
  expect(owner.getCanvasTransform().scale).toBeLessThan(1);
  await space.history.undo();
  expect(edits).toBe(0);
  space.focus('main-canvas');
  expect(space.getFocusedViewId()).not.toBe('main-canvas');
  owner.swapScreens();
  expect(space.getFocusedViewId()).toBe('main-canvas');
  await space.history.undo();
  expect(edits).toBe(1);
  owner.swapScreens();
  await space.history.undo();
  expect(edits).toBe(1);
  expect(endTextEditing).toHaveBeenCalledTimes(2);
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

it('suspends the canvas output only when its miniature is fully tucked', () => {
  let advance = (_progress: number) => {};
  const owner = createCodeModePresentation((update) => {
    advance = update;
    return () => {};
  });
  owner.setMode('code');
  owner.selectView(CODE_PROJECT_TAB);
  advance(1);
  owner.setMode('design');
  const layout = {
    getSnapshot: () => ({ maximizedPaneId: null }),
    subscribe: () => () => {},
  };
  const visibility = codeModeCanvasVisibility(layout, 'main', owner);
  owner.setBounds({
    application: { x: 0, y: 0, width: 1200, height: 800 },
    preview: { x: 400, y: 60, width: 780, height: 720 },
  });
  owner.setMode('code');
  owner.park('left');
  expect(visibility.isVisible()).toBe(true);
  advance(1);
  expect(visibility.isVisible()).toBe(false);
  owner.revealPip();
  expect(visibility.isVisible()).toBe(true);
  advance(1);
  owner.swapScreens();
  advance(1);
  owner.park('right');
  advance(1);
  expect(visibility.isVisible()).toBe(true);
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
  owner.setMode('code');
  owner.selectView(CODE_PROJECT_TAB);
  owner.setMode('design');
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

it('preserves canvas camera and transient selection through repeated screen swaps', () => {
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
  const selection = createSelectionStore();
  const release = connectCodeModeCanvas(
    owner,
    { viewport, viewportSize, selection, scene: createSceneStore() },
    createEditorSpace(),
    () => true,
  );
  owner.setMode('code');
  const readCamera = () => {
    const { x, y, scale } = viewport.getState();
    return { x, y, scale };
  };
  viewport.getState().setViewport({ x: 31, y: 47 });
  const pipCamera = readCamera();
  for (let i = 0; i < 3; i++) {
    owner.swapScreens();
    expect(viewport.getState().scale).toBe(pipCamera.scale);
    owner.swapScreens();
    expect(viewport.getState().scale).toBeCloseTo(pipCamera.scale);
    expect(viewport.getState().x).toBeCloseTo(pipCamera.x);
    expect(viewport.getState().y).toBeCloseTo(pipCamera.y);
  }
  owner.setMode('design');
  expect(readCamera()).toEqual({ x: 100, y: 50, scale: 2 });
  release();
});

it('keeps the rendered camera fixed while the presentation wrapper swaps or resizes', () => {
  let advance = (_progress: number) => {};
  const owner = createCodeModePresentation((update) => {
    advance = update;
    return () => {};
  });
  owner.setBounds({
    application: { x: 0, y: 0, width: 1200, height: 800 },
    preview: { x: 400, y: 60, width: 780, height: 720 },
  });
  const viewport = createViewportStore();
  const viewportSize = createCanvasViewportSizeStore();
  viewportSize
    .getState()
    .setVisible(
      { x: 400, y: 60, width: 780, height: 720 },
      { x: 400, y: 60, width: 780, height: 720 },
    );
  viewport.getState().setViewport({ x: 31, y: 47, scale: 2 });
  const release = connectCodeModeCanvas(
    owner,
    {
      viewport,
      viewportSize,
      selection: createSelectionStore(),
      scene: createSceneStore(),
    },
    createEditorSpace(),
    () => true,
  );
  owner.setMode('code');
  const camera = viewport.getState();
  const changed = vi.fn();
  const unsubscribe = viewport.subscribe(changed);
  try {
    owner.swapScreens();
    advance(0.25);
    advance(0.5);
    advance(1);
    owner.swapScreens();
    advance(1);
    owner.resize({ width: 360, height: 240 }, { x: 600, y: 500 });
    expect(changed).not.toHaveBeenCalled();
    expect(viewport.getState()).toBe(camera);
  } finally {
    unsubscribe();
    release();
  }
});
