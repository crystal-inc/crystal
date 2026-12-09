import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  codeProjectPreviewReference,
  type CodeProject,
  type CodeProjectPreviewState,
} from '@repo/api-contracts';
import { createCodeProjectPreviews } from '@/features/editor/core/code-projects/codeProjectPreviews';
import { FIRST_PANEL_SPACE_PANE } from '@/features/editor/core/editor-space/panelSpacePanes';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { AgentChatWorkspaceComponent } from '@/features/editor/ui/agent-chat/cards/AgentChatWorkspaceComponent';

const mock = vi.hoisted(() => {
  const content = { close: vi.fn() };
  const preview = { open: vi.fn() };
  const doc = { id: 'canvas' };
  const createBrowser = vi.fn((): typeof content | null => content);
  const entry = vi.fn(() => preview);
  return {
    flags: { spaces: true },
    openExternal: vi.fn(async (_url: string) => undefined),
    getProject: vi.fn<() => Promise<{ project: CodeProject }>>(),
    content,
    preview,
    doc,
    owner: {
      controller: { getSnapshot: () => ({ contextWorkspaceId: doc.id }) },
      createBrowser,
      previews: { entry },
    },
    createBrowser,
    entry,
    focusBrowserSpace: vi.fn((_match: (adapter: unknown) => boolean) => false),
    openBrowserSpace: vi.fn((_content: unknown) => true),
    open: vi.fn((_content: unknown, _options: unknown) => true),
  };
});
vi.mock('@/features/editor/core/hooks/useEditorTabs', () => ({
  useEditorTabsOwner: () => mock.owner,
  useOptionalEditorTabsOwner: () => mock.owner,
}));
vi.mock('@/features/editor/core/workspace/EditorSpaceContext', () => ({
  useEditorSpace: () => ({
    focusBrowserSpace: mock.focusBrowserSpace,
    openBrowserSpace: mock.openBrowserSpace,
    open: mock.open,
  }),
}));
vi.mock('@/features/editor/core/workspace/WorkspaceDocContext', () => ({
  useWorkspaceDoc: () => mock.doc,
  useOptionalWorkspaceDoc: () => mock.doc,
  useOptionalWorkspaceDocumentBinding: () => null,
}));
vi.mock('@/features/editor/core/engine/currentDoc', () => ({
  getCurrentDoc: () => mock.doc,
}));
vi.mock(
  '@/features/editor/core/code-projects/mutations/useWorkspaceProjects',
  () => ({
    useWorkspaceProjects: () => ({}),
  }),
);
vi.mock('@/features/auth/core/authServices', () => ({
  useOptionalAuthServices: () => null,
}));
vi.mock('@/features/workspace-runtime/workspaceDocumentReferences', () => ({
  getWorkspaceDocumentRef: () => undefined,
}));
vi.mock('@/features/workspace-runtime/WorkspaceRuntimeProvider', () => ({
  useOptionalWorkspaceDocumentService: () => null,
}));
vi.mock('@/features/workspace-catalog', () => ({
  useOptionalWorkspaceCatalog: () => null,
  workspaceReferenceForCatalog: vi.fn(),
}));
vi.mock('@/features/editor/core/workspace/workspaceViewIdentity', () => ({
  useWorkspaceViewIdentity: () => ({ key: 'canvas' }),
}));
vi.mock('@/features/editor/core/hooks/useCanvasState', () => ({
  useCanvasPorts: () => ({}),
}));
vi.mock('@/features/editor/core/hooks/usePage', () => ({
  usePageActions: () => ({}),
}));
vi.mock('@/features/editor/core/hooks/useEditorNavigationIntent', () => ({
  useEditorNavigationIntent: () => () => undefined,
}));
vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({}),
}));
vi.mock('@/platform', () => ({
  getClientHost: () => ({
    browser: { openExternal: mock.openExternal },
    localAi: { codeProject: mock.getProject },
  }),
}));
vi.mock('@/features/editor/core/editor-tabs/spacesEnabled', () => ({
  get SPACES_ENABLED() {
    return mock.flags.spaces;
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  mock.flags.spaces = true;
  mock.entry.mockImplementation(() => mock.preview);
  mock.createBrowser.mockImplementation(() => mock.content);
  mock.focusBrowserSpace.mockImplementation(() => false);
  mock.getProject.mockReset();
  mock.openBrowserSpace.mockImplementation(() => true);
});

const project = { id: 'project', name: 'Storefront', workspaceId: 'canvas' };
const openCodeProject = () =>
  renderHook(() => useEditorTabActions()).result.current.openCodeProject;

it('opens a new preview in a Space beside the design, leaving Main alone', () => {
  expect(openCodeProject()(project)).toBe(true);
  expect(mock.createBrowser).toHaveBeenCalledExactlyOnceWith(
    FIRST_PANEL_SPACE_PANE,
    null,
    'canvas',
    project,
  );
  expect(mock.openBrowserSpace).toHaveBeenCalledExactlyOnceWith(mock.content);
  expect(mock.open).not.toHaveBeenCalled();
  expect(mock.entry).toHaveBeenCalledWith(project);
  expect(mock.preview.open).toHaveBeenCalledOnce();
});

it('reuses the view already showing this project instead of opening another', () => {
  mock.focusBrowserSpace.mockImplementation(() => true);
  expect(openCodeProject()(project)).toBe(true);
  expect(mock.createBrowser).not.toHaveBeenCalled();
  expect(mock.openBrowserSpace).not.toHaveBeenCalled();
  expect(mock.preview.open).toHaveBeenCalledOnce();
  // It looks for this project of this workspace, and nothing else.
  const matches = mock.focusBrowserSpace.mock.calls[0]![0];
  const view = (workspaceId: string, id: string) => ({
    browser: { workspaceId, codeProject: { id } },
  });
  expect(matches(view('canvas', 'project'))).toBe(true);
  expect(matches(view('canvas', 'other'))).toBe(false);
  expect(matches(view('other', 'project'))).toBe(false);
  expect(matches({ browser: { workspaceId: 'canvas' } })).toBeFalsy();
});

it('closes the new view and reports failure when no Space can take it', () => {
  mock.openBrowserSpace.mockImplementation(() => false);
  expect(openCodeProject()(project)).toBe(false);
  expect(mock.content.close).toHaveBeenCalledOnce();
  expect(mock.preview.open).not.toHaveBeenCalled();
});

it('replaces the requested view without looking for another one', () => {
  const target = {
    paneId: FIRST_PANEL_SPACE_PANE,
    anchor: null,
    viewId: 'recent',
  };
  expect(openCodeProject()(project, target)).toBe(true);
  expect(mock.focusBrowserSpace).not.toHaveBeenCalled();
  expect(mock.open).toHaveBeenCalledExactlyOnceWith(mock.content, {
    replace: target,
  });
  expect(mock.openBrowserSpace).not.toHaveBeenCalled();
  expect(mock.preview.open).toHaveBeenCalledOnce();
});

describe('with Spaces off', () => {
  const ready: CodeProjectPreviewState = {
    phase: 'ready',
    attemptId: 'attempt',
    url: 'http://localhost:5173',
    step: null,
    error: null,
    logs: '',
    pid: 1,
    processGroupId: 1,
    logFile: null,
  };
  const previews = () =>
    createCodeProjectPreviews(async () => ({
      project: {
        ...project,
        directory: '/local/project',
        status: 'ready',
        preview: { command: 'npm run dev' },
        runtime: ready,
      },
    }));

  it('opens the project preview in the system browser', async () => {
    vi.useFakeTimers();
    mock.flags.spaces = false;
    const owned = previews();
    mock.entry.mockImplementation(((ref: typeof project) =>
      owned.entry(ref)) as never);
    expect(openCodeProject()(project)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(mock.openExternal).toHaveBeenCalledExactlyOnceWith(
      'http://localhost:5173/',
    );
    expect(mock.createBrowser).not.toHaveBeenCalled();
    expect(mock.openBrowserSpace).not.toHaveBeenCalled();
    expect(mock.focusBrowserSpace).not.toHaveBeenCalled();
  });

  it('opens a preview the agent already launched and answers with the outcome', async () => {
    vi.useFakeTimers();
    mock.flags.spaces = false;
    const owned = previews();
    mock.entry.mockImplementation(((ref: typeof project) =>
      owned.entry(ref)) as never);
    const actions = renderHook(() => useEditorTabActions()).result.current;
    const outcome = actions.openCodeProjectExternally(project, {
      ...project,
      directory: '/local/project',
      status: 'ready',
      runtime: ready,
    });
    await vi.advanceTimersByTimeAsync(0);
    await expect(outcome).resolves.toEqual({
      ok: true,
      url: 'http://localhost:5173/',
    });
    expect(mock.openExternal).toHaveBeenCalledExactlyOnceWith(
      'http://localhost:5173/',
    );
  });

  it('starts nothing for a request already withdrawn', async () => {
    mock.flags.spaces = false;
    const owned = previews();
    const entry = owned.entry(project);
    const open = vi.spyOn(entry, 'open');
    const opened = vi.spyOn(entry, 'opened');
    mock.entry.mockImplementation((() => entry) as never);
    const actions = renderHook(() => useEditorTabActions()).result.current;
    const outcome = actions.openCodeProjectExternally(
      project,
      {
        ...project,
        directory: '/local/project',
        status: 'ready',
        runtime: ready,
      },
      AbortSignal.abort(),
    );
    await expect(outcome).resolves.toEqual({ ok: false, reason: 'stopped' });
    expect(open).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    expect(mock.openExternal).not.toHaveBeenCalled();
  });

  it('leaves the external opening to Spaces when they are on', () => {
    const actions = renderHook(() => useEditorTabActions()).result.current;
    expect(actions.openCodeProjectExternally(project)).toBeNull();
    expect(mock.entry).not.toHaveBeenCalled();
  });

  it('opens a local preview address in the system browser, and nothing else', async () => {
    mock.flags.spaces = false;
    const actions = renderHook(() => useEditorTabActions()).result.current;
    await expect(
      actions.openBrowserPreview('http://127.0.0.1:3000'),
    ).resolves.toBe(true);
    expect(mock.openExternal).toHaveBeenCalledExactlyOnceWith(
      'http://127.0.0.1:3000/',
    );
    await expect(
      actions.openBrowserPreview('https://example.com'),
    ).resolves.toBe(false);
    expect(mock.openExternal).toHaveBeenCalledOnce();
    expect(mock.openBrowserSpace).not.toHaveBeenCalled();
  });

  it.each([
    {
      card: 'a Code Project',
      references: [codeProjectPreviewReference(project.id)],
      message: 'The project preview could not be opened.',
    },
    {
      card: 'an older preview URL',
      references: [],
      message: 'The browser is unavailable.',
    },
  ])(
    'reports when the system browser cannot open $card from chat',
    async ({ references, message }) => {
      mock.flags.spaces = false;
      const owned = previews();
      mock.entry.mockImplementation(((ref: typeof project) =>
        owned.entry(ref)) as never);
      mock.getProject.mockResolvedValueOnce({
        project: {
          ...project,
          directory: '/local/project',
          status: 'ready',
          runtime: ready,
        },
      });
      let rejectOpening: (error: Error) => void = () => undefined;
      mock.openExternal.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectOpening = reject;
          }),
      );
      render(
        <AgentChatWorkspaceComponent
          documentId={project.workspaceId}
          artifact={{
            kind: 'ui',
            component: 'action-card',
            id: 'action:preview',
            title: 'Preview Storefront',
            action: { type: 'open-browser', url: 'http://localhost:5173' },
            references,
          }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Show preview' }));
      await waitFor(() => expect(mock.openExternal).toHaveBeenCalledOnce());
      const stillOpening = screen.queryByRole('button', { name: 'Opening…' });
      rejectOpening(new Error('OS denied the opening'));
      expect(stillOpening?.hasAttribute('disabled')).toBe(true);
      expect((await screen.findByRole('alert')).textContent).toBe(message);
      expect(
        screen
          .getByRole('button', { name: 'Show preview' })
          .hasAttribute('disabled'),
      ).toBe(false);
    },
  );
});
