import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  CodeModeProvider,
  useCodeModeOwner,
} from '@/features/editor/core/code-mode/CodeModeContext';
import type { CodeModePresentation } from '@/features/editor/core/code-mode/codeModePresentation';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';

afterEach(cleanup);
it('makes the same canvas editable and restores its selection when promoted from PiP', async () => {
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
    return <EditorCanvases main={<canvas data-testid='same-renderer' />} />;
  }
  const mounted = render(
    <WorkspaceDocProvider value={doc}>
      <CanvasSessionProvider value={view.session}>
        <EditorSpaceProvider>
          <CodeModeProvider>
            <Fixture />
          </CodeModeProvider>
        </EditorSpaceProvider>
      </CanvasSessionProvider>
    </WorkspaceDocProvider>,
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
    expect(view.session.state.isEditable()).toBe(false);
    expect(canvas.closest('[inert]')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show canvas' }));
    act(() => captured.owner?.finishTransition());

    expect(screen.getByTestId('same-renderer')).toBe(canvas);
    expect(canvas.closest('[inert]')).toBeNull();
    expect(view.session.state.isEditable()).toBe(true);
    expect(view.session.state.getSelection().targets).toBe(
      designSelection.targets,
    );
    expect(
      screen.queryByRole('button', { name: /Canvas: click to select/ }),
    ).toBeNull();

    act(() => view.session.state.clearSelection());
    expect(
      view.session.binding.state.selection.getState().selection.targets.size,
    ).toBe(0);
    await user.click(screen.getByRole('button', { name: 'Show app' }));
    act(() => captured.owner?.finishTransition());
    expect(view.session.state.isEditable()).toBe(false);
    expect(canvas.closest('[inert]')).not.toBeNull();
    act(() => captured.owner?.setMode('design'));
    expect(view.session.state.isEditable()).toBe(true);
    expect(canvas.closest('[inert]')).toBeNull();
  } finally {
    mounted.unmount();
    view.close();
    await doc.destroy();
  }
});
