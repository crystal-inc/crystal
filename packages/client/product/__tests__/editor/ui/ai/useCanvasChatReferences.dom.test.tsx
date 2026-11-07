import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTargets } from '@repo/engine/scene';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { presentCanvasView } from '@/features/editor/core/engine/canvasViewPresentation';
import { createSelectionStore } from '@/features/editor/core/stores/selection';
import { useCanvasChatReferences } from '@/features/editor/ui/ai/composer/useCanvasChatReferences';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';

const disposals: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  cleanup();
  for (const dispose of disposals.splice(0).reverse()) await dispose();
});
async function canvas(workspaceId: string, viewId: string, nodeId: string) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  disposals.push(() => doc.destroy());
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode({
    ...createTestNode('frame'),
    id: nodeId,
    name: nodeId,
  });
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId,
      paneId: viewId,
      resource: {
        kind: 'canvas',
        key: doc.id,
      },
    },
    () => true,
  );
  disposals.push(() => view.close());
  return {
    ...view,
    doc,
    page,
    selection: view.session.binding.state.selection,
  };
}
function mount(space: ReturnType<typeof createEditorSpace>) {
  const update = vi.fn<AiPromptEditorHandle['updateCanvasReference']>();
  const commit = vi.fn();
  const composer: AiPromptEditorHandle = {
    focus() {},
    updateCanvasReference: update,
    commitCanvasReference: commit,
    markSubmitted() {},
    removeAttachment: () => false,
    insertAttachments() {},
  };
  const ref = { current: composer };
  const hook = renderHook(() => useCanvasChatReferences(ref), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <EditorSpaceProvider space={space}>{children}</EditorSpaceProvider>
    ),
  });
  return { ...hook, update, commit };
}
function browser(space: ReturnType<typeof createEditorSpace>) {
  return space.register({
    descriptor: {
      viewId: 'browser',
      paneId: 'space-1',
      resource: { kind: 'browser', key: 'browser' },
    },
    signal: new AbortController().signal,
    commands: {},
    release() {},
  });
}

it.each(['design', 'code'] as const)(
  'follows a late Space canvas beside a browser in %s mode and waits for the completed selection',
  async (mode) => {
    const space = createEditorSpace();
    disposals.push(browser(space));
    const { update } = mount(space);
    const view = await canvas(crypto.randomUUID(), 'space-canvas', 'Hero');
    const selection =
      mode === 'code'
        ? createSelectionStore(
            () => view.page.sceneGraph,
            () => {},
            view.session.binding.state.scene,
          )
        : view.selection;
    if (mode === 'code')
      disposals.push(presentCanvasView(view.selection, selection));
    act(() => {
      disposals.push(space.register(view.session.content));
      space.focus('space-canvas');
    });
    update.mockClear();
    let finish!: (commit: boolean) => void;
    act(() => {
      finish = selection.getState().beginSelectionInteraction();
      selection.getState().setSelection(nodeSceneTargets(['Hero']), 'preview');
    });
    expect(update).not.toHaveBeenCalled();
    act(() => finish(true));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        label: 'Hero',
        nodeIds: ['Hero'],
        source: { documentId: view.doc.id, pageId: view.page.id },
      }),
      false,
    );
    if (mode === 'code')
      expect(view.selection.getState().selection.targets.size).toBe(0);
  },
);

it('restores a Space selection on opening chat and stops observing a closed canvas', async () => {
  const view = await canvas(crypto.randomUUID(), 'space-canvas', 'Hero');
  const space = createEditorSpace();
  const unregister = space.register(view.session.content);
  view.selection.getState().setSelection(nodeSceneTargets(['Hero']));
  const { update } = mount(space);
  expect(update).toHaveBeenLastCalledWith(
    expect.objectContaining({ nodeIds: ['Hero'] }),
    true,
  );
  act(unregister);
  update.mockClear();
  act(() => view.selection.getState().clearSelection());
  expect(update).not.toHaveBeenCalled();
});

it('keeps the previous canvas reference when focusing a second workspace or a browser', async () => {
  const first = await canvas(crypto.randomUUID(), 'first', 'Hero');
  const second = await canvas(crypto.randomUUID(), 'second', 'Footer');
  const space = createEditorSpace();
  disposals.push(
    space.register(first.session.content),
    space.register(second.session.content),
    browser(space),
  );
  const { update, commit } = mount(space);
  act(() =>
    first.selection.getState().setSelection(nodeSceneTargets(['Hero'])),
  );
  expect(update).toHaveBeenLastCalledWith(
    expect.objectContaining({ nodeIds: ['Hero'] }),
    false,
  );
  act(() => space.focus('second'));
  expect(commit).toHaveBeenCalledTimes(1);
  act(() =>
    second.selection.getState().setSelection(nodeSceneTargets(['Footer'])),
  );
  expect(update).toHaveBeenLastCalledWith(
    expect.objectContaining({ nodeIds: ['Footer'] }),
    false,
  );
  act(() => space.focus('browser'));
  expect(commit).toHaveBeenCalledTimes(2);
  update.mockClear();
  act(() => first.selection.getState().clearSelection());
  expect(update).not.toHaveBeenCalled();
});
