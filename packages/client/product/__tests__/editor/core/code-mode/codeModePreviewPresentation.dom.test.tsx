import { act, cleanup, render, screen } from '@testing-library/react';
import { useCallback } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import {
  EditorTabsProvider,
  useEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import {
  EditorSpaceProvider,
  EditorContentPresentation,
  useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  createBrowserContent,
  type BrowserContentRequest,
} from '@/features/editor/core/browser/browserContent';
import { createCodeModePreviewLifecycle } from '@/features/editor/core/code-mode/codeModePreviewLifecycle';
import { createEditorSpaceStorage } from '@/features/editor/core/storage/editorSpaceStorage';
import type { BrowserHost } from '@/platform/BrowserHost';

afterEach(cleanup);

const project = { id: 'project', name: 'App', workspaceId: 'workspace' };
function setup(failStart = false) {
  const ownerId = crypto.randomUUID();
  let editor!: NonNullable<ReturnType<typeof useEditorSpace>>;
  let tabs!: ReturnType<typeof useEditorTabsOwner>;
  const close = vi.fn(async () => {});
  const create = vi.fn<BrowserHost['create']>(() => ({
    readiness: Promise.resolve(),
    getSnapshot: () => ({
      url: null,
      title: 'App',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: null,
      errorUrl: null,
      notice: null,
      focused: false,
      profilePersistent: false,
      documentId: 0,
      picking: false,
      selection: null,
    }),
    subscribe: () => () => {},
    navigate: async () => {},
    back: async () => {},
    forward: async () => {},
    reload: async () => {},
    stop: async () => {},
    focus: async () => {},
    updateView: async () => {},
    close,
  }));
  const host: BrowserHost = { create, openExternal: async () => {} };
  function Content({ request }: { request: BrowserContentRequest }) {
    useMountEffect(() => request.start(() => {}));
    return (
      <EditorContentPresentation>
        <span>Project browser</span>
      </EditorContentPresentation>
    );
  }
  const createContent = (paneId = 'presentation') =>
    createBrowserContent(
      host,
      (request) => <Content request={request} />,
      null,
      { paneId, workspaceId: project.workspaceId, codeProject: project },
    )!;
  function Harness() {
    editor = useEditorSpace()!;
    tabs = useEditorTabsOwner();
    const publish = editor.publishOutlet;
    const codeOutlet = useCallback(
      (element: HTMLDivElement | null) => publish('presentation', element),
      [publish],
    );
    const designOutlet = useCallback(
      (element: HTMLDivElement | null) => publish('side', element),
      [publish],
    );
    return (
      <>
        <div data-testid='design' ref={designOutlet} />
        <div data-testid='code' ref={codeOutlet} />
      </>
    );
  }
  const view = render(
    <EditorTabsProvider
      ownerId={ownerId}
      createBrowser={createContent}
      createCanvas={() => null}
    >
      <EditorSpaceProvider persistence={{ ownerId, content: {} }}>
        <Harness />
      </EditorSpaceProvider>
    </EditorTabsProvider>,
  );
  act(() => {
    tabs.controller.open(
      { kind: 'canvas', workspaceId: project.workspaceId, pageId: 'page-1' },
      'Page 1',
    );
    tabs.controller.open(
      { kind: 'canvas', workspaceId: project.workspaceId, pageId: 'page-2' },
      'Page 2',
    );
  });
  const lifecycle = createCodeModePreviewLifecycle({
    getVisibleContents: () => editor.getVisibleContents(),
    create: () => createContent(),
    present: (content) => editor.present(content),
    start: () => {
      if (failStart) throw new Error('Startup failed');
    },
  });
  const saved = () => {
    act(() => window.dispatchEvent(new Event('pagehide')));
    return createEditorSpaceStorage(ownerId).read();
  };
  return {
    lifecycle,
    create,
    close,
    view,
    saved,
    getEditor: () => editor,
    getTabs: () => tabs,
    createContent,
  };
}

it('keeps Page 2, tabs and persisted panes unchanged throughout preview open and exit', async () => {
  const test = setup();
  const before = test.getTabs().controller.getSnapshot();
  const panes = test.getEditor().getPanes();
  const persisted = test.saved();
  const route = window.location.href;
  act(() => {
    test.lifecycle.open(project, true);
  });
  expect(test.getTabs().controller.getSnapshot()).toEqual(before);
  expect(test.getEditor().getPanes()).toBe(panes);
  expect(test.saved()).toEqual(persisted);
  expect(window.location.href).toBe(route);
  expect(screen.getByTestId('code').textContent).toBe('Project browser');
  await act(() => test.lifecycle.close(project));
  expect(test.getTabs().controller.getSnapshot()).toEqual(before);
  expect(test.saved()).toEqual(persisted);
  expect(screen.queryByText('Project browser')).toBeNull();
  expect(window.location.href).toBe(route);
});

it('borrows the visible browser without replacing an existing split or creating another guest', async () => {
  const test = setup();
  const existing = test.createContent('side');
  act(() => {
    test.getEditor().open(existing);
    test.getEditor().layoutOwner.resizePair('main', 'side', 0.37);
  });
  const before = test.getTabs().controller.getSnapshot();
  const panes = test.getEditor().getPanes();
  const persisted = test.saved();
  expect(test.create).toHaveBeenCalledTimes(1);
  act(() => {
    test.lifecycle.open(project, false);
  });
  expect(test.getTabs().controller.getSnapshot()).toEqual(before);
  expect(test.getEditor().getPanes()).toBe(panes);
  expect(test.saved()).toEqual(persisted);
  expect(screen.getByTestId('code').textContent).toBe('Project browser');
  expect(screen.getByTestId('design').textContent).toBe('');
  expect(test.create).toHaveBeenCalledTimes(1);
  act(() => test.lifecycle.hide());
  expect(screen.getByTestId('design').textContent).toBe('Project browser');
  expect(screen.getByTestId('code').textContent).toBe('');
  expect(test.saved()).toEqual(persisted);
  expect(test.close).not.toHaveBeenCalled();
});

it('detaches Code-owned permanent content on Design and closes it only at provider teardown', async () => {
  const test = setup();
  act(() => {
    test.lifecycle.open(project, false);
  });
  act(() => test.lifecycle.hide());
  expect(screen.queryByText('Project browser')).toBeNull();
  expect(test.close).not.toHaveBeenCalled();
  act(() => {
    test.lifecycle.open(project, false);
  });
  expect(test.create).toHaveBeenCalledTimes(1);
  act(() => test.lifecycle.dispose());
  expect(test.close).toHaveBeenCalledOnce();
  expect(screen.queryByText('Project browser')).toBeNull();
  expect(test.getEditor().getPanes()).toHaveLength(0);
});

it('reserves an empty presentation during preparation without touching the existing split', () => {
  const test = setup();
  act(() => {
    test.getEditor().open(test.createContent('side'));
  });
  const tabs = test.getTabs().controller.getSnapshot();
  const panes = test.getEditor().getPanes();
  const persisted = test.saved();
  act(() => test.lifecycle.prepare());
  expect(screen.queryByText('Project browser')).toBeNull();
  expect(test.getTabs().controller.getSnapshot()).toBe(tabs);
  expect(test.getEditor().getPanes()).toBe(panes);
  expect(test.saved()).toEqual(persisted);
  act(() => test.lifecycle.hide());
  expect(screen.getByTestId('design').textContent).toBe('Project browser');
  expect(test.close).not.toHaveBeenCalled();
});

it('a failed startup leaves Page 2 and the persisted Design layout unchanged', async () => {
  const test = setup(true);
  const tabs = test.getTabs().controller.getSnapshot();
  const panes = test.getEditor().getPanes();
  const persisted = test.saved();
  act(() => test.lifecycle.prepare());
  act(() => {
    expect(() => test.lifecycle.open(project, true)).toThrow('Startup failed');
  });
  expect(test.getTabs().controller.getSnapshot()).toBe(tabs);
  expect(test.getEditor().getPanes()).toBe(panes);
  expect(test.saved()).toEqual(persisted);
  await act(() => test.lifecycle.close(project));
  expect(test.getTabs().controller.getSnapshot()).toBe(tabs);
  expect(test.saved()).toEqual(persisted);
  expect(test.close).toHaveBeenCalled();
});
