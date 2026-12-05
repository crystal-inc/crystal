import { render, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CodeProject } from '@repo/api-contracts';
import { CodeProjectWorkspaceAttachment } from '@/features/editor/core/code-projects/CodeProjectWorkspaceAttachment';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { FIRST_PANEL_SPACE_PANE } from '@/features/editor/core/editor-space/panelSpacePanes';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { RouterProvider } from '@/navigation/RouterProvider';

type BrowserMatch = (view: {
  browser: { workspaceId: string; codeProject: { id: string } };
}) => boolean;

const mock = vi.hoisted(() => ({
  doc: null as WorkspaceDoc | null,
  principal: 'alice',
  contextWorkspaceId: 'canvas',
  createBrowser: vi.fn(() => ({ close: vi.fn() })),
  focusBrowserSpace: vi.fn((_matches: BrowserMatch) => false),
  openBrowserSpace: vi.fn(() => true),
  unregister: vi.fn(),
  openPreview: vi.fn(),
  opened: vi.fn(),
  register: vi.fn(),
}));
vi.mock('@/features/editor/core/hooks/useEditorTabs', () => {
  const owner = {
    controller: {
      getSnapshot: () => ({ contextWorkspaceId: mock.contextWorkspaceId }),
    },
    createBrowser: mock.createBrowser,
    previews: {
      entry: () => ({ open: mock.openPreview, opened: mock.opened }),
    },
  };
  return {
    useOptionalEditorTabsOwner: () => owner,
    useEditorTabsOwner: () => owner,
  };
});
vi.mock('@/features/editor/core/workspace/EditorSpaceContext', () => ({
  useEditorSpace: () => ({
    focusBrowserSpace: mock.focusBrowserSpace,
    openBrowserSpace: mock.openBrowserSpace,
  }),
}));
vi.mock('@/features/auth/core/authServices', () => ({
  useOptionalAuthServices: () => ({
    session: {
      getSnapshot: () => ({
        status: 'authenticated',
        principal: { userId: mock.principal },
      }),
    },
  }),
}));
vi.mock('@/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/platform')>();
  return {
    ...actual,
    getClientHost: () => ({
      ...actual.getClientHost(),
      browser: { create: vi.fn(), openExternal: vi.fn() },
      localAi: { registerCodeProjectWorkspace: mock.register },
    }),
  };
});
afterEach(async () => {
  cleanup();
  setCurrentDoc(null);
  await mock.doc?.destroy();
  vi.clearAllMocks();
  mock.principal = 'alice';
  mock.contextWorkspaceId = 'canvas';
  mock.doc = null;
});
async function attach() {
  mock.doc = await WorkspaceTesting.open({ workspaceId: 'canvas' });
  let open!: (project: CodeProject, signal: AbortSignal) => void;
  mock.register.mockImplementation((_workspace, _principal, next) => {
    open = next;
    return mock.unregister;
  });
  const doc = mock.doc;
  setCurrentDoc(doc);
  const result = render(
    <RouterProvider>
      <WorkspaceDocProvider value={doc}>
        <CodeProjectWorkspaceAttachment document={doc} />
      </WorkspaceDocProvider>
    </RouterProvider>,
  );
  return { ...result, open };
}
const project: CodeProject = {
  id: 'project',
  name: 'Storefront',
  workspaceId: 'canvas',
  directory: '/local/project',
  status: 'ready',
};
it('opens a new project preview in a Space and reuses an existing matching project', async () => {
  const f = await attach();
  expect(mock.register).toHaveBeenCalledWith(
    'canvas',
    'alice',
    expect.any(Function),
  );
  f.open(project, new AbortController().signal);
  expect(mock.opened).toHaveBeenLastCalledWith(project);
  expect(mock.createBrowser).toHaveBeenCalledExactlyOnceWith(
    FIRST_PANEL_SPACE_PANE,
    null,
    'canvas',
    { id: 'project', name: 'Storefront', workspaceId: 'canvas' },
  );
  expect(mock.openBrowserSpace).toHaveBeenCalledExactlyOnceWith(
    mock.createBrowser.mock.results[0]!.value,
  );
  mock.focusBrowserSpace.mockImplementationOnce((matches) => {
    expect(
      matches({ browser: { workspaceId: 'other', codeProject: project } }),
    ).toBe(false);
    return matches({ browser: { workspaceId: 'canvas', codeProject: project } });
  });
  f.open(project, new AbortController().signal);
  expect(mock.focusBrowserSpace).toHaveBeenCalledTimes(2);
  expect(mock.createBrowser).toHaveBeenCalledOnce();
  expect(mock.openBrowserSpace).toHaveBeenCalledOnce();
  expect(mock.opened).toHaveBeenCalledTimes(2);
  f.unmount();
  expect(mock.unregister).toHaveBeenCalledOnce();
});
it('rejects cross-workspace results, cancelled callbacks and a changed account', async () => {
  const f = await attach();
  expect(() =>
    f.open({ ...project, workspaceId: 'other' }, new AbortController().signal),
  ).toThrow('workspace-unavailable');
  expect(() => f.open(project, AbortSignal.abort())).toThrow();
  mock.principal = 'bob';
  expect(() => f.open(project, new AbortController().signal)).toThrow(
    'workspace-unavailable',
  );
  mock.principal = 'alice';
  mock.contextWorkspaceId = 'other';
  expect(() => f.open(project, new AbortController().signal)).toThrow(
    'workspace-unavailable',
  );
  expect(mock.createBrowser).not.toHaveBeenCalled();
  expect(mock.focusBrowserSpace).not.toHaveBeenCalled();
  expect(mock.opened).not.toHaveBeenCalled();
});
