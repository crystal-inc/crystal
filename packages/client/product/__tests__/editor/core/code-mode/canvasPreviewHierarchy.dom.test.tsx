import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
it('enters nested children with completed double-clicks through the native read-only PiP and keeps Design selection intact', async () => {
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
  // against the real preview state, graph, spatial index and completed input.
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
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Show canvas' }));
    act(() => owner?.finishTransition());
    act(() =>
      view.session.binding.state.viewport
        .getState()
        .setViewport({ x: 0, y: 0, scale: 1 }),
    );
    const input = screen.getByRole('button', {
      name: 'Canvas: click to select, Space-drag to pan',
    });
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    const user = userEvent.setup();
    const targets = () => [
      ...view.session.state.getSelection().targets.values(),
    ];
    await user.pointer({ target: input, coords: { clientX: 60, clientY: 60 } });
    expect(view.session.state.getSelection().hoveredTarget).toEqual(
      nodeSceneTarget('group'),
    );
    await user.click(input);
    expect(targets()).toEqual([nodeSceneTarget('group')]);
    // The next completed click enters one direct child, using native hierarchy rules.
    await user.click(input);
    expect(targets()).toEqual([nodeSceneTarget('nested')]);
    await user.dblClick(input);
    expect(targets()).toEqual([nodeSceneTarget('child')]);
    await user.pointer({
      target: input,
      coords: { clientX: 100, clientY: 60 },
    });
    expect(view.session.state.getSelection().hoveredTarget).toEqual(
      nodeSceneTarget('sibling'),
    );
    await user.click(input);
    expect(targets()).toEqual([nodeSceneTarget('sibling')]);
    // Repeating a click on an already selected leaf must not briefly remove
    // its native contour between pointerdown and pointerup.
    const hoverChanges: Array<unknown> = [];
    const stopHover = view.session.state.subscribe(() => {
      hoverChanges.push(view.session.state.getSelection().hoveredTarget);
    });
    await user.pointer({ target: input, keys: '[MouseLeft>]' });
    expect(view.session.state.getSelection().hoveredTarget).toEqual(
      nodeSceneTarget('sibling'),
    );
    await user.pointer({ keys: '[/MouseLeft]' });
    stopHover();
    expect(hoverChanges).not.toContain(null);
    expect(targets()).toEqual([nodeSceneTarget('sibling')]);
    expect(view.session.state.isEditable()).toBe(false);
    expect(view.session.binding.state.selection.getState().selection).toBe(
      designSelection,
    );
    expect(view.session.state.getEditingState().nodeId).toBeNull();
    await user.keyboard('[Delete]');
    expect(graph.getNode('sibling')).toBeDefined();
    for (const gesture of [
      'window drag',
      'Space pan',
      'middle pan',
      'cancel',
      'wheel',
      'focusout',
    ]) {
      await user.keyboard('[Escape]');
      await user.click(input);
      expect(targets()).toEqual([nodeSceneTarget('group')]);
      if (gesture === 'window drag') {
        await user.pointer([
          {
            target: input,
            keys: '[MouseLeft>]',
            coords: { clientX: 100, clientY: 60 },
          },
          { coords: { clientX: 130, clientY: 60 } },
          { coords: { clientX: 100, clientY: 60 } },
          { keys: '[/MouseLeft]' },
        ]);
      } else if (gesture === 'Space pan') {
        await user.keyboard('[Space>]');
        await user.click(input);
        await user.keyboard('[/Space]');
      } else if (gesture === 'middle pan') {
        await user.pointer([
          { target: input, keys: '[MouseMiddle>]' },
          { keys: '[/MouseMiddle]' },
        ]);
      } else if (gesture === 'cancel') {
        await user.pointer({ target: input, keys: '[MouseLeft>]' });
        window.dispatchEvent(new Event('pointercancel'));
        await user.pointer({ keys: '[/MouseLeft]' });
      } else if (gesture === 'focusout') {
        await user.pointer({ target: input, keys: '[MouseLeft>]' });
        input.blur();
        await user.pointer({ keys: '[/MouseLeft]' });
      } else {
        input.dispatchEvent(new WheelEvent('wheel', { deltaY: 0 }));
      }
      await user.click(input);
      expect(targets(), gesture).toEqual([nodeSceneTarget('group')]);
      await user.click(input);
      expect(targets(), gesture).toEqual([nodeSceneTarget('nested')]);
    }
  } finally {
    mounted.unmount();
    releaseRenderer();
    handler.destroy();
    dirtyTracker.dispose();
    view.close();
    await doc.destroy();
  }
});
