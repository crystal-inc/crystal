import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
import { createRef, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTargets } from '@repo/engine/scene';
import { canvasReference } from '@repo/api-contracts';
import * as Y from 'yjs';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { presentCanvasView } from '@/features/editor/core/engine/canvasViewPresentation';
import { createSelectionStore } from '@/features/editor/core/stores/selection';
import { useCanvasChatReferences } from '@/features/editor/ui/ai/composer/useCanvasChatReferences';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';

const disposals: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  cleanup();
  for (const dispose of disposals.splice(0).reverse()) await dispose();
});
async function canvas(
  workspaceId: string,
  viewId: string,
  nodeId: string,
  backend?: 'yjs' | 'compact',
) {
  const doc = await WorkspaceTesting.open({
    workspaceId,
    ...(backend ? { backend } : {}),
  });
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
    pruneCanvasReferences() {},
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

function mountDraft(
  space: ReturnType<typeof createEditorSpace>,
  view: Awaited<ReturnType<typeof canvas>>,
  initial = 'Help ',
) {
  const editor = createRef<AiPromptEditorHandle>();
  function Draft() {
    const [value, setValue] = useState(initial);
    useCanvasChatReferences(editor);
    return (
      <AiChatInput
        id='draft'
        value={value}
        onValueChange={setValue}
        editorRef={editor}
      />
    );
  }
  render(
    <WorkspaceDocProvider value={view.doc}>
      <EditorSpaceProvider space={space}>
        <Draft />
      </EditorSpaceProvider>
    </WorkspaceDocProvider>,
  );
  act(() => editor.current?.focus('end'));
  return screen.getByRole('textbox', { name: 'Ask AI' });
}

it('removes the live chat context when the selected node is deleted', async () => {
  const view = await canvas(crypto.randomUUID(), 'space-canvas', 'Hero');
  const space = createEditorSpace();
  disposals.push(space.register(view.session.content));
  const input = mountDraft(space, view);
  act(() => view.selection.getState().setSelection(nodeSceneTargets(['Hero'])));
  expect(input.textContent).toBe('Help Hero');
  act(() => view.page.sceneGraph.removeNode('Hero'));
  expect(input.textContent).toBe('Help ');
});

it.each([false, true])(
  'removes context when another collaborator deletes the referenced node, browser focused: %s',
  async (browserFocused) => {
    const view = await canvas(
      crypto.randomUUID(),
      'space-canvas',
      'Hero',
      'yjs',
    );
    const peer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: view.doc.id, backend: 'yjs' },
      Y.encodeStateAsUpdate(view.doc.ydoc),
    );
    disposals.push(() => peer.destroy());
    const space = createEditorSpace();
    disposals.push(space.register(view.session.content));
    const input = mountDraft(space, view);
    act(() =>
      view.selection.getState().setSelection(nodeSceneTargets(['Hero'])),
    );
    expect(input.textContent).toBe('Help Hero');
    if (browserFocused)
      act(() => {
        disposals.push(browser(space));
        space.focus('browser');
      });
    peer.getPages()[0]!.sceneGraph.removeNode('Hero');
    act(() =>
      WorkspaceTesting.applyYUpdate(
        view.doc,
        Y.encodeStateAsUpdate(peer.ydoc, Y.encodeStateVector(view.doc.ydoc)),
      ),
    );
    expect(input.textContent).toBe('Help ');
  },
);

it('keeps only surviving nodes in a partially deleted chat selection', async () => {
  const view = await canvas(crypto.randomUUID(), 'space-canvas', 'Hero');
  view.page.sceneGraph.addNode({
    ...createTestNode('frame'),
    id: 'Footer',
    name: 'Footer',
  });
  const space = createEditorSpace();
  disposals.push(space.register(view.session.content));
  const input = mountDraft(space, view);
  act(() =>
    view.selection
      .getState()
      .setSelection(nodeSceneTargets(['Hero', 'Footer'])),
  );
  act(() => view.page.sceneGraph.removeNode('Hero'));
  expect(input.textContent).toBe('Help Footer');
});

it('cleans a restored draft whose referenced node was deleted while chat was closed', async () => {
  const view = await canvas(crypto.randomUUID(), 'space-canvas', 'Hero');
  view.page.sceneGraph.removeNode('Hero');
  const space = createEditorSpace();
  disposals.push(space.register(view.session.content));
  const input = mountDraft(space, view, 'Help [Hero](crystal-node:Hero)');
  expect(input.textContent).toBe('Help ');
});

it('keeps context from another document with the same node ID', async () => {
  const first = await canvas(crypto.randomUUID(), 'first', 'Hero');
  const second = await canvas(crypto.randomUUID(), 'second', 'Hero');
  const space = createEditorSpace();
  disposals.push(
    space.register(first.session.content),
    space.register(second.session.content),
  );
  const foreign = canvasReference({
    label: 'Other Hero',
    nodeIds: ['Hero'],
    source: { documentId: second.doc.id, pageId: second.page.id },
  });
  const input = mountDraft(space, first, `Help ${foreign} `);
  act(() =>
    first.selection.getState().setSelection(nodeSceneTargets(['Hero'])),
  );
  act(() => first.page.sceneGraph.removeNode('Hero'));
  expect(input.textContent).toBe('Help Other Hero ');
});

it('keeps a draft reference when its node moves to another page', async () => {
  const view = await canvas(crypto.randomUUID(), 'space-canvas', 'Hero');
  const destination = view.doc.getPage(view.doc.addPage('Other page'))!;
  const node = view.page.sceneGraph.getNode('Hero')!;
  const space = createEditorSpace();
  disposals.push(space.register(view.session.content));
  const input = mountDraft(space, view);
  act(() => view.selection.getState().setSelection(nodeSceneTargets(['Hero'])));
  act(() => {
    WorkspaceTesting.runYTransaction(view.doc, () => {
      view.page.sceneGraph.removeNode('Hero');
      destination.sceneGraph.addNode({ ...node, name: 'Moved Hero' });
    });
  });
  expect(destination.sceneGraph.getNode('Hero')?.name).toBe('Moved Hero');
  expect(input.textContent).toBe('Help Moved Hero');
});

it('removes a deleted context without inserting an unfinished selection preview', async () => {
  const view = await canvas(crypto.randomUUID(), 'space-canvas', 'Hero');
  view.page.sceneGraph.addNode({
    ...createTestNode('frame'),
    id: 'Footer',
    name: 'Footer',
  });
  const space = createEditorSpace();
  disposals.push(space.register(view.session.content));
  const input = mountDraft(space, view);
  act(() => view.selection.getState().setSelection(nodeSceneTargets(['Hero'])));
  let finish!: (commit: boolean) => void;
  act(() => {
    finish = view.selection.getState().beginSelectionInteraction();
    view.selection
      .getState()
      .setSelection(nodeSceneTargets(['Footer']), 'preview');
    view.page.sceneGraph.removeNode('Hero');
  });
  expect(input.textContent).toBe('Help ');
  act(() => finish(true));
  expect(input.textContent).toBe('Help Footer');
});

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
