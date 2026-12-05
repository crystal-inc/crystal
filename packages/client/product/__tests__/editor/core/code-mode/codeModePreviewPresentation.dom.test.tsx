import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useCallback, useLayoutEffect } from 'react';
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
import type { BrowserHost, BrowserState } from '@/platform/BrowserHost';
import { createBrowserToolExecution } from '@/features/editor/core/browser/browserToolExecution';
import {
  storedWorkspaceRefKey,
  type StoredWorkspaceRef,
} from '@/features/workspace-runtime/storedWorkspaceRef';

afterEach(cleanup);

const project = { id: 'project', name: 'App', workspaceId: 'workspace' };
function setup(failStart = false, reference?: StoredWorkspaceRef) {
  const ownerId = crypto.randomUUID();
  let editor!: NonNullable<ReturnType<typeof useEditorSpace>>;
  let tabs!: ReturnType<typeof useEditorTabsOwner>;
  const close = vi.fn(async () => {});
  const screenshot = vi.fn(async () => ({
    mediaType: 'image/png' as const,
    base64: 'iVBORw0KGgo=',
  }));
  const reload = vi.fn();
  const create = vi.fn<BrowserHost['create']>(() => {
    let state: BrowserState = {
      url: 'http://localhost:5173',
      title: 'App',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: null,
      errorUrl: null,
      notice: null,
      focused: false,
      profilePersistent: false,
      documentId: 1,
      picking: false,
      selection: null,
    };
    const listeners = new Set<() => void>();
    const emit = () => listeners.forEach((listener) => listener());
    return {
      readiness: Promise.resolve(),
      getSnapshot: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      navigate: async (url) => {
        state = { ...state, url, documentId: state.documentId + 1 };
        emit();
      },
      reload: async () => {
        reload();
        state = { ...state, documentId: state.documentId + 1 };
        emit();
      },
      screenshot,
      back: async () => {},
      forward: async () => {},
      stop: async () => {},
      focus: async () => {},
      updateView: async () => {},
      close,
    };
  });
  const host: BrowserHost = { create, openExternal: async () => {} };
  function Content({ request }: { request: BrowserContentRequest }) {
    useMountEffect(() => request.start(() => {}));
    return (
      <EditorContentPresentation>
        <span>Project browser</span>
      </EditorContentPresentation>
    );
  }
  const createContent = (paneId = 'presentation', reference = project) =>
    createBrowserContent(
      host,
      (request) => <Content request={request} />,
      null,
      { paneId, workspaceId: reference.workspaceId, codeProject: reference },
    )!;
  function Harness() {
    const currentEditor = useEditorSpace()!;
    const currentTabs = useEditorTabsOwner();
    useLayoutEffect(() => {
      editor = currentEditor;
      tabs = currentTabs;
    }, [currentEditor, currentTabs]);
    const publish = currentEditor.publishOutlet;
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
      createBrowser={(paneId, _url, workspaceId, codeProject) =>
        createContent(
          paneId,
          codeProject ? { ...codeProject, workspaceId } : project,
        )
      }
      createCanvas={() => null}
    >
      <EditorSpaceProvider persistence={{ ownerId, content: {} }}>
        <Harness />
      </EditorSpaceProvider>
    </EditorTabsProvider>,
  );
  act(() => {
    tabs.controller.open(
      {
        kind: 'canvas',
        workspaceId: project.workspaceId,
        pageId: 'page-1',
        ...(reference ? { reference } : {}),
      },
      'Page 1',
    );
    tabs.controller.open(
      {
        kind: 'canvas',
        workspaceId: project.workspaceId,
        pageId: 'page-2',
        ...(reference ? { reference } : {}),
      },
      'Page 2',
    );
  });
  const lifecycle = createCodeModePreviewLifecycle({
    getVisibleContents: () => editor.getVisiblePaneContents(),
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
    reference,
    screenshot,
    reload,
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

it('reuses a project-linked extra Code tab and preserves the main Project tab', async () => {
  const test = setup();
  const extra = { ...project, id: 'docs', name: 'Documentation' };
  const other = { ...project, id: 'admin', name: 'Admin' };
  const openMain = vi.fn(async () => {});
  act(() => {
    test.lifecycle.open(project, false);
    test
      .getEditor()
      .bindCodeProjectPreview(openMain, ({ id }) => id === project.id);
  });
  const main = test.getEditor().presentation?.content;

  await act(async () => {
    expect(await test.getEditor().openCodeProjectPreview(extra, false)).toBe(
      true,
    );
  });
  const docsTab = test.getEditor().selectedCodeBrowser;
  expect(docsTab?.adapter.browser?.codeProject?.id).toBe(extra.id);
  expect(test.getEditor().presentation?.content).toBe(main);

  await act(async () => {
    expect(await test.getEditor().openCodeProjectPreview(other)).toBe(true);
    expect(await test.getEditor().openCodeProjectPreview(extra, false)).toBe(
      true,
    );
  });
  expect(test.getEditor().codeBrowserTabs).toHaveLength(2);
  expect(test.getEditor().selectedCodeBrowser).toBe(docsTab);
  expect(openMain).not.toHaveBeenCalled();
  expect(
    await test
      .getEditor()
      .openCodeProjectPreview({ ...extra, workspaceId: 'foreign' }, false),
  ).toBe(false);

  await act(async () => {
    expect(await test.getEditor().openCodeProjectPreview(project, true)).toBe(
      true,
    );
  });
  expect(openMain).toHaveBeenCalledExactlyOnceWith(project);
  expect(test.getEditor().selectedCodeBrowser).toBeUndefined();
  expect(test.getEditor().presentation?.content).toBe(main);
  expect(test.getEditor().codeBrowserTabs).toHaveLength(2);

  act(() => test.getEditor().closeCodeProjectBrowser(extra));
  expect(
    test
      .getEditor()
      .codeBrowserTabs.map(({ adapter }) => adapter.browser?.codeProject?.id),
  ).toEqual([other.id]);
  expect(test.getEditor().presentation?.content).toBe(main);
});

// Needs a browser beside Main, which only Spaces can open or restore.
it.skipIf(!SPACES_ENABLED)(
  'borrows the visible browser without replacing an existing split or creating another guest',
  async () => {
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
  },
);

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

// Needs a browser beside Main, which only Spaces can open or restore.
it.skipIf(!SPACES_ENABLED)(
  'reserves an empty presentation during preparation without touching the existing split',
  () => {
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
  },
);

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

function browserTool(
  test: ReturnType<typeof setup>,
  reference = test.reference,
) {
  const editor = test.getEditor();
  return createBrowserToolExecution({
    workspaceId: project.workspaceId,
    ...(reference ? { workspaceKey: storedWorkspaceRefKey(reference) } : {}),
    editor: {
      ...editor,
      getFocusedViewId: () => editor.space.getFocusedViewId(),
    },
    create: () => {
      throw new Error('Must reuse the current guest');
    },
    assertAccess() {},
  });
}

it.each([
  undefined,
  {
    workspaceId: project.workspaceId,
    origin: { kind: 'local', accountId: 'owner', libraryId: 'library' },
  },
  {
    workspaceId: project.workspaceId,
    origin: {
      kind: 'hosted',
      accountId: 'owner',
      endpoint: 'https://api.example.test/',
    },
  },
] satisfies (StoredWorkspaceRef | undefined)[])(
  'exposes the Code preview to list, screenshot, reload and navigation without changing Design (%j)',
  async (reference) => {
    const test = setup(false, reference);
    // The executor retains an acquired owner even across subsequent React renders.
    const execute = browserTool(test);
    const tabs = test.getTabs().controller.getSnapshot();
    const panes = test.getEditor().getPanes();
    const saved = test.saved();
    act(() => {
      test.lifecycle.open(project, true);
    });
    const listed = await execute({ action: 'list' }, 'list');
    expect('views' in listed.result && listed.result.views).toEqual([
      expect.objectContaining({
        visible: true,
        selected: true,
        codeProject: { id: project.id, name: project.name },
      }),
    ]);
    if (!('views' in listed.result)) throw new Error('Expected browser list');
    const viewId = listed.result.views[0]!.viewId;
    await execute({ action: 'screenshot', viewId, viewport: 'user' }, 'look');
    expect(test.screenshot).toHaveBeenCalledWith(
      expect.objectContaining({ viewport: 'user' }),
      expect.any(AbortSignal),
    );
    await execute({ action: 'reload', viewId }, 'reload');
    await execute(
      { action: 'open', viewId, url: 'http://localhost:5173/settings' },
      'navigate',
    );
    expect(test.reload).toHaveBeenCalledOnce();
    expect(test.create).toHaveBeenCalledOnce();
    expect(test.getTabs().controller.getSnapshot()).toBe(tabs);
    expect(test.getEditor().getPanes()).toBe(panes);
    expect(test.saved()).toEqual(saved);
    act(() => test.lifecycle.hide());
    expect((await execute({ action: 'list' }, 'after-hide')).result).toEqual({
      views: [],
    });
    await expect(
      execute({ action: 'screenshot', viewId }, 'retired'),
    ).rejects.toThrow('unknown-view');
  },
);

// Needs a browser beside Main, which only Spaces can open or restore.
it.skipIf(!SPACES_ENABLED)(
  'lists a borrowed Design browser once and hides it during Code preparation',
  async () => {
    const test = setup();
    const existing = test.createContent('side');
    act(() => test.getEditor().open(existing));
    const execute = browserTool(test);
    act(() => test.lifecycle.prepare());
    const preparing = await execute({ action: 'list' }, 'preparing');
    expect('views' in preparing.result && preparing.result.views).toEqual([
      expect.objectContaining({ visible: false }),
    ]);
    act(() => {
      test.lifecycle.open(project, false);
    });
    const shown = await execute({ action: 'list' }, 'shown');
    expect('views' in shown.result && shown.result.views).toEqual([
      expect.objectContaining({
        visible: true,
        viewId: existing.adapter.descriptor.viewId,
      }),
    ]);
    expect(test.create).toHaveBeenCalledOnce();
  },
);

it('does not publish an in-flight screenshot after a permanent Code preview is hidden', async () => {
  const test = setup();
  const execute = browserTool(test);
  act(() => {
    test.lifecycle.open(project, false);
  });
  const result = (await execute({ action: 'list' }, 'list')).result;
  if (!('views' in result)) throw new Error('Expected browser list');
  let finish!: (image: { mediaType: 'image/png'; base64: string }) => void;
  test.screenshot.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const work = execute(
    { action: 'screenshot', viewId: result.views[0]!.viewId },
    'look',
  );
  const rejected = expect(work).rejects.toThrow('unknown-view');
  await waitFor(() => expect(test.screenshot).toHaveBeenCalledOnce());
  act(() => test.lifecycle.hide());
  expect(test.close).not.toHaveBeenCalled();
  finish({ mediaType: 'image/png', base64: 'iVBORw0KGgo=' });
  await rejected;
});

// Needs a browser beside Main, which only Spaces can open or restore.
it.skipIf(!SPACES_ENABLED)(
  'isolates saved browsers from two libraries with the same raw document ID',
  async () => {
    const first: StoredWorkspaceRef = {
      workspaceId: project.workspaceId,
      origin: { kind: 'local', accountId: 'owner', libraryId: 'first' },
    };
    const second: StoredWorkspaceRef = {
      ...first,
      origin: {
        ...first.origin,
        kind: 'local',
        libraryId: 'second',
        accountId: 'owner',
      },
    };
    const test = setup(false, first);
    const firstBrowser = test.createContent('side');
    act(() => test.getEditor().open(firstBrowser));
    const firstTab = test.getTabs().controller.getSnapshot().activeTabId!;
    const firstExecute = browserTool(test, first);
    act(() => {
      test.getTabs().controller.open(
        {
          kind: 'canvas',
          workspaceId: project.workspaceId,
          pageId: 'page-b',
          reference: second,
        },
        'Library B',
      );
    });
    const secondExecute = browserTool(test, second);
    expect(
      (await secondExecute({ action: 'list' }, 'before-code')).result,
    ).toEqual({ views: [] });
    await expect(
      secondExecute(
        { action: 'reload', viewId: firstBrowser.adapter.descriptor.viewId },
        'foreign',
      ),
    ).rejects.toThrow('unknown-view');
    expect(test.reload).not.toHaveBeenCalled();
    act(() => {
      test.lifecycle.open(project, false);
    });
    const secondList = (await secondExecute({ action: 'list' }, 'code')).result;
    expect('views' in secondList && secondList.views).toEqual([
      expect.objectContaining({ visible: true }),
    ]);
    if (!('views' in secondList)) throw new Error('Expected browser list');
    expect(secondList.views[0]!.viewId).not.toBe(
      firstBrowser.adapter.descriptor.viewId,
    );
    act(() => test.lifecycle.hide());
    expect(
      (await secondExecute({ action: 'list' }, 'after-code')).result,
    ).toEqual({ views: [] });
    act(() => test.getTabs().controller.activate(firstTab));
    const restored = (await firstExecute({ action: 'list' }, 'first')).result;
    expect('views' in restored && restored.views).toEqual([
      expect.objectContaining({
        viewId: firstBrowser.adapter.descriptor.viewId,
        visible: true,
      }),
    ]);
    expect(test.create).toHaveBeenCalledTimes(2);
  },
);
