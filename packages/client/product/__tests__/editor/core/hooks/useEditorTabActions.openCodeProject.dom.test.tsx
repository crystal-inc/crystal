import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  codeProjectPreviewReference,
  type CodeProject,
  type CodeProjectPreviewState,
} from '@repo/api-contracts';
import { createCodeProjectPreviews } from '@/features/editor/core/code-projects/codeProjectPreviews';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { AgentChatWorkspaceComponent } from '@/features/editor/ui/agent-chat/cards/AgentChatWorkspaceComponent';

const mock = vi.hoisted(() => {
  const doc = { id: 'canvas' };
  const entry = vi.fn();
  return {
    openExternal: vi.fn(async (_url: string) => undefined),
    getProject: vi.fn<() => Promise<{ project: CodeProject }>>(),
    doc,
    owner: {
      controller: { getSnapshot: () => ({ contextWorkspaceId: doc.id }) },
      previews: { entry },
    },
    entry,
  };
});
vi.mock('@/features/editor/core/hooks/useEditorTabs', () => ({
  useEditorTabsOwner: () => mock.owner,
  useOptionalEditorTabsOwner: () => mock.owner,
}));
vi.mock('@/features/editor/core/workspace/EditorSpaceContext', () => ({
  useEditorSpace: () => null,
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

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  mock.entry.mockReset();
  mock.getProject.mockReset();
});

const project = { id: 'project', name: 'Storefront', workspaceId: 'canvas' };
const openCodeProject = () =>
  renderHook(() => useEditorTabActions()).result.current.openCodeProject;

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
  const owned = previews();
  mock.entry.mockImplementation(((ref: typeof project) =>
    owned.entry(ref)) as never);
  const outcome = openCodeProject()(project);
  await vi.advanceTimersByTimeAsync(0);
  await expect(outcome).resolves.toEqual({
    ok: true,
    url: 'http://localhost:5173/',
  });
  expect(mock.openExternal).toHaveBeenCalledExactlyOnceWith(
    'http://localhost:5173/',
  );
});

it('opens a preview the agent already launched and answers with the outcome', async () => {
  vi.useFakeTimers();
  const owned = previews();
  mock.entry.mockImplementation(((ref: typeof project) =>
    owned.entry(ref)) as never);
  const actions = renderHook(() => useEditorTabActions()).result.current;
  const outcome = actions.openCodeProject(project, {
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
  const owned = previews();
  const entry = owned.entry(project);
  const open = vi.spyOn(entry, 'open');
  const opened = vi.spyOn(entry, 'opened');
  mock.entry.mockImplementation((() => entry) as never);
  const actions = renderHook(() => useEditorTabActions()).result.current;
  const outcome = actions.openCodeProject(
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

it('opens a local preview address in the system browser, and nothing else', async () => {
  const actions = renderHook(() => useEditorTabActions()).result.current;
  await expect(
    actions.openBrowserPreview('http://127.0.0.1:3000'),
  ).resolves.toBe(true);
  expect(mock.openExternal).toHaveBeenCalledExactlyOnceWith(
    'http://127.0.0.1:3000/',
  );
  await expect(actions.openBrowserPreview('https://example.com')).resolves.toBe(
    false,
  );
  expect(mock.openExternal).toHaveBeenCalledOnce();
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
