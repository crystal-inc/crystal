import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import { nodeSceneTarget, sceneTargetKey } from '@repo/engine/scene';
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

afterEach(cleanup);
it('routes native canvas hover and selection without an overlay or agent context and drops it on leaving Code', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'pip-selection-ui' });
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode({
    ...createTestNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 50 },
    }),
    id: 'test-rect',
  });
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
  const captured: { owner: CodeModePresentation | null } = { owner: null };
  function Fixture() {
    const owner = useCodeModeOwner();
    useMountEffect(() => {
      captured.owner = owner;
    });
    return (
      <CodeModeOpening
        designRect={{ x: 0, y: 0, width: 1200, height: 800 }}
        hidden={false}
      >
        {() => <canvas data-testid='same-renderer' />}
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
  const resolveTarget = vi.fn(
    (_point: { x: number; y: number }, _primary?: boolean) =>
      nodeSceneTarget('test-rect'),
  );
  const releaseRenderer = view.session.attachRenderer(
    {
      id: 'native-preview',
      pointing: {
        resolveTarget,
        resolveClickTarget: (point, primary) => resolveTarget(point, primary),
        cancelClickSequence() {},
      },
      beginReset: async () => {},
      endReset() {},
      resync() {},
      settleApplied: async () => true,
    },
    null,
  );
  const user = userEvent.setup();
  try {
    const canvas = screen.getByTestId('same-renderer');
    view.session.binding.state.selection
      .getState()
      .select(nodeSceneTarget('test-rect'));
    const designSelection =
      view.session.binding.state.selection.getState().selection;
    expect(view.session.state.getSelection().targets.size).toBe(1);
    act(() => {
      captured.owner?.setBounds({
        application: { x: 0, y: 0, width: 1200, height: 800 },
        preview: { x: 400, y: 60, width: 780, height: 720 },
      });
      captured.owner?.setMode('code');
      view.session.binding.state.viewport
        .getState()
        .setViewport({ x: 0, y: 0, scale: 1 });
    });
    expect(view.session.state.getSelection().targets.size).toBe(0);
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Show canvas' }));
    act(() => captured.owner?.finishTransition());
    act(() =>
      view.session.binding.state.viewport
        .getState()
        .setViewport({ x: 0, y: 0, scale: 1 }),
    );
    const input = screen.getByRole('button', {
      name: 'Canvas: click to select, Space-drag to pan',
    });
    await user.pointer({ target: input, coords: { clientX: 30, clientY: 40 } });
    expect(view.session.state.getSelection().hoveredTarget).toEqual(
      nodeSceneTarget('test-rect'),
    );
    await user.pointer([
      {
        target: input,
        keys: '[MouseLeft>]',
        coords: { clientX: 30, clientY: 40 },
      },
      { keys: '[/MouseLeft]' },
    ]);
    expect(resolveTarget).toHaveBeenCalledWith({ x: 30, y: 40 }, false);
    expect(
      view.session.state
        .getSelection()
        .targets.has(sceneTargetKey(nodeSceneTarget('test-rect'))),
    ).toBe(true);
    expect(
      mounted.container.querySelector('[data-pip-selection], polygon'),
    ).toBeNull();
    expect(view.session.state.isEditable()).toBe(false);
    expect(view.session.state.getContainerLabelVisibility?.()).toBe('visible');
    expect(view.session.binding.state.selection.getState().selection).toBe(
      designSelection,
    );
    await user.keyboard('[Delete]');
    expect(page.sceneGraph.getNode('test-rect')).toBeDefined();
    await user.keyboard('[Escape]');
    expect(view.session.state.getSelection().targets.size).toBe(0);
    await user.click(input);
    act(() => captured.owner?.setMode('design'));
    expect(mounted.container.querySelector('[data-pip-selection]')).toBeNull();
    expect(screen.getByTestId('same-renderer')).toBe(canvas);
    expect(view.session.state.getSelection().targets.size).toBe(1);
    act(() => captured.owner?.setMode('code'));
    expect(view.session.state.getSelection().targets.size).toBe(0);
    expect(view.session.state.getSelection().hoveredTarget).toBeNull();
  } finally {
    releaseRenderer();
    mounted.unmount();
    view.close();
    await doc.destroy();
  }
});
