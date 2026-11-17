import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import {
  SelectionHandler,
  DirtyTracker,
  InteractionTaskScope,
  FULL_DETAIL,
  reconcileSpatialIndex,
  type SharedEngineContext,
} from '@repo/renderer';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { SpatialIndex, WorldTransformCache } from '@repo/engine/geometry';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  CodeModeProvider,
  useCodeModeOwner,
} from '@/features/editor/core/code-mode/CodeModeContext';
import type { CodeModePresentation } from '@/features/editor/core/code-mode/codeModePresentation';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { CodeModeOpening } from '@/features/editor/ui/editor/components/CodeModeOpening';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('allows nested chat selection in Code and restores the native Design hierarchy', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'pip-native-child-entry',
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  for (const [id, type, parent, x, y, width, height] of [
    ['root', 'frame', null, 0, 0, 400, 400],
    ['group', 'group', 'root', 20, 20, 200, 200],
    ['nested', 'group', 'group', 10, 10, 120, 120],
    ['child', 'rect', 'nested', 10, 10, 40, 40],
    ['sibling', 'rect', 'nested', 60, 10, 40, 40],
  ] as const) {
    graph.addNode(
      { ...createTestNode(type, { transform: { x, y, width, height } }), id },
      parent,
    );
  }
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
  const dirtyTracker = new DirtyTracker(view.session.state);
  // GPU/DOM command dispatch is not needed: exercise the real pointing handler
  // against the canonical selection state, graph, and spatial index.
  const context = {
    canvas: document.createElement('canvas'),
    state: view.session.state,
    localScene: new LocalScene(graph),
    spatialIndex,
    worldTransformCache: new WorldTransformCache(),
    textEditing: null,
    dirtyTracker,
    interactionTasks: new InteractionTaskScope(),
    lodFlags: FULL_DETAIL,
    getPlugin: () => undefined,
    requestRender() {},
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    presence: {
      getLocalPresence: () => null,
      getRemotePresences: () => new Map(),
      setLocalPresence() {},
      subscribe: () => () => {},
    },
  } as unknown as SharedEngineContext;
  const handler = new SelectionHandler();
  handler.init(context);
  const releaseRenderer = view.session.attachRenderer(
    {
      id: 'native-child-entry',
      pointing: handler,
      beginReset: async () => {},
      endReset() {},
      resync() {},
      settleApplied: async () => true,
    },
    null,
  );
  let owner: CodeModePresentation | null = null;
  function Fixture() {
    const presentation = useCodeModeOwner();
    useMountEffect(() => {
      owner = presentation;
    });
    return (
      <CodeModeOpening
        designRect={{ x: 0, y: 0, width: 1200, height: 800 }}
        hidden={false}
      >
        {() => <canvas />}
      </CodeModeOpening>
    );
  }
  const mounted = render(
    <CanvasSessionProvider value={view.session}>
      <EditorSpaceProvider>
        <CodeModeProvider>
          <Fixture />
        </CodeModeProvider>
      </EditorSpaceProvider>
    </CanvasSessionProvider>,
  );
  try {
    view.session.binding.state.selection
      .getState()
      .select(nodeSceneTarget('root'));
    const designSelection =
      view.session.binding.state.selection.getState().selection;
    act(() => {
      owner?.setBounds({
        application: { x: 0, y: 0, width: 1200, height: 800 },
        preview: { x: 400, y: 60, width: 780, height: 720 },
      });
      owner?.setMode('code');
      view.session.binding.state.viewport
        .getState()
        .setViewport({ x: 0, y: 0, scale: 1 });
    });
    expect(view.session.state.isEditable()).toBe(true);
    expect(view.session.state.getSelection().targets).toBe(
      designSelection.targets,
    );
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    const targets = () => [
      ...view.session.binding.state.selection
        .getState()
        .selection.targets.values(),
    ];
    const point = { x: 60, y: 60 };
    act(() => handler.hover(point));
    expect(view.session.state.getSelection().hoveredTarget).toEqual(
      nodeSceneTarget('group'),
    );
    expect(targets()).toEqual([nodeSceneTarget('root')]);
    act(() => handler.select(point, false));
    expect(targets()).toEqual([nodeSceneTarget('group')]);
    act(() => handler.select(point, false));
    expect(targets()).toEqual([nodeSceneTarget('nested')]);

    act(() => {
      owner?.setMode('design');
      view.session.binding.state.viewport
        .getState()
        .setViewport({ x: 0, y: 0, scale: 1 });
      handler.hover(point);
    });
    expect(targets()).toEqual([nodeSceneTarget('root')]);
    expect(view.session.state.getSelection().hoveredTarget).toEqual(
      nodeSceneTarget('group'),
    );
    act(() => handler.select(point, false));
    expect(targets()).toEqual([nodeSceneTarget('group')]);
    act(() => handler.select(point, false));
    expect(targets()).toEqual([nodeSceneTarget('nested')]);
    act(() => {
      handler.select(point, false);
      handler.select(point, false);
    });
    expect(targets()).toEqual([nodeSceneTarget('child')]);
  } finally {
    mounted.unmount();
    releaseRenderer();
    handler.destroy();
    dirtyTracker.dispose();
    view.close();
    await doc.destroy();
  }
});
