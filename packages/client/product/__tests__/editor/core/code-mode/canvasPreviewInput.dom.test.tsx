import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  CodeModeProvider,
  useCodeModeOwner,
} from '@/features/editor/core/code-mode/CodeModeContext';
import {
  CODE_CANVAS_TAB,
  CODE_PROJECT_TAB,
  type CodeModePresentation,
} from '@/features/editor/core/code-mode/codeModePresentation';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  EditorContentPresentation,
  EditorSpaceProvider,
  useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { createBrowserContent } from '@/features/editor/core/browser/browserContent';
import {
  EditorTabsProvider,
  useEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';

afterEach(cleanup);
it('makes the same canvas editable and restores its selection when promoted from PiP', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'pip-selection-ui' });
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode({
    ...createTestNode('frame', {
      transform: { x: 10, y: 20, width: 100, height: 50 },
    }),
    id: 'test-frame',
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
  const guest = createBrowserContent(
    { create: vi.fn(), openExternal: async () => {} },
    () => (
      <EditorContentPresentation>Project preview</EditorContentPresentation>
    ),
    null,
    {
      paneId: 'presentation',
      workspaceId: doc.id,
      codeProject: { id: 'app', name: 'App' },
    },
  )!;
  const captured: { owner: CodeModePresentation | null; open?: () => void } = {
    owner: null,
  };
  function Fixture() {
    const owner = useCodeModeOwner()!;
    const editor = useEditorSpace()!;
    const tabs = useEditorTabsOwner();
    useMountEffect(() => {
      captured.owner = owner;
      tabs.controller.open(
        { kind: 'canvas', workspaceId: doc.id, pageId: page.id },
        page.name,
      );
      captured.open = () => {
        editor.present(guest, owner.isProjectVisible, undefined, owner, doc.id);
        owner.placeViewInPip(CODE_CANVAS_TAB, [
          CODE_CANVAS_TAB,
          CODE_PROJECT_TAB,
        ]);
      };
    });
    return <EditorCanvases main={<canvas data-testid='same-renderer' />} />;
  }
  const mounted = render(
    <WorkspaceDocProvider value={doc}>
      <CanvasSessionProvider value={view.session}>
        <EditorTabsProvider
          ownerId={crypto.randomUUID()}
          createCanvas={() => null}
          createBrowser={() => null}
        >
          <EditorSpaceProvider>
            <CodeModeProvider>
              <Fixture />
            </CodeModeProvider>
          </EditorSpaceProvider>
        </EditorTabsProvider>
      </CanvasSessionProvider>
    </WorkspaceDocProvider>,
  );
  const user = userEvent.setup();
  try {
    const canvas = screen.getByTestId('same-renderer');
    view.session.binding.state.selection
      .getState()
      .select(nodeSceneTarget('test-frame'));
    const designSelection =
      view.session.binding.state.selection.getState().selection;
    expect(view.session.state.getSelection().targets.size).toBe(1);
    act(() => {
      captured.owner?.setBounds({
        application: { x: 0, y: 0, width: 1200, height: 800 },
        preview: { x: 400, y: 60, width: 780, height: 720 },
      });
      captured.owner?.setMode('code');
      captured.open?.();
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
    guest.close();
    view.close();
    await doc.destroy();
  }
});
