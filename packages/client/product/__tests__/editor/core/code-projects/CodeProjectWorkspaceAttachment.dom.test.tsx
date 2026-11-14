import { render, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CodeProject } from '@repo/api-contracts';
import { CodeProjectWorkspaceAttachment } from '@/features/editor/core/code-projects/CodeProjectWorkspaceAttachment';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';

const mock = vi.hoisted(() => ({
  doc: null as WorkspaceDoc | null,
  principal: 'alice',
  code: true,
  existing: false,
  presented: false,
  open: vi.fn(() => true),
  select: vi.fn(() => true),
  reload: vi.fn(async () => {}),
  address: null as string | null,
  unregister: vi.fn(),
  opened: vi.fn(),
  register: vi.fn(),
}));
vi.mock('@/features/editor/core/hooks/useEditorTabs', () => ({
  useOptionalEditorTabsOwner: () => ({}),
  useEditorTabsOwner: () => ({
    controller: { getSnapshot: () => ({ contextWorkspaceId: 'canvas' }) },
    previews: { entry: () => ({ opened: mock.opened }) },
  }),
}));
const existingPreview = {
  adapter: {
    signal: new AbortController().signal,
    browser: {
      workspaceId: 'canvas',
      codeProject: { id: 'project' },
    },
  },
};
vi.mock('@/features/editor/core/workspace/EditorSpaceContext', () => ({
  useEditorSpace: () => ({
    getVisibleContents: () => [existingPreview],
    getPresentedContent: () => (mock.presented ? existingPreview : null),
    isCodePresentationActive: () => mock.code,
    openCodeProjectPreview: mock.open,
    selectCodeBrowser: mock.select,
    getContents: () => [
      ...(mock.existing ? [existingPreview] : []),
      ...(mock.address
        ? [
            {
              adapter: {
                descriptor: { paneId: 'presentation', viewId: 'browser' },
                signal: new AbortController().signal,
                browser: {
                  workspaceId: 'canvas',
                  getSession: () => ({ reload: mock.reload }),
                },
                captureViewState: () => ({ url: mock.address }),
              },
            },
          ]
        : []),
    ],
  }),
}));
vi.mock('@/features/editor/core/engine/currentDoc', () => ({
  getCurrentDoc: () => mock.doc,
}));
vi.mock('@/features/editor/core/workspace/workspaceEditAuthority', () => ({
  assertWorkspaceCanEdit: vi.fn(),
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
vi.mock('@/platform', () => ({
  getClientHost: () => ({
    localAi: { registerCodeProjectWorkspace: mock.register },
  }),
}));
afterEach(async () => {
  cleanup();
  await mock.doc?.destroy();
  vi.clearAllMocks();
  mock.principal = 'alice';
  mock.code = true;
  mock.existing = false;
  mock.presented = false;
  mock.doc = null;
  mock.address = null;
});
async function attach() {
  mock.doc = await WorkspaceTesting.open({ workspaceId: 'canvas' });
  let open!: (project: CodeProject, signal: AbortSignal) => Promise<void>;
  mock.register.mockImplementation((_workspace, _principal, next) => {
    open = next;
    return mock.unregister;
  });
  const doc = mock.doc;
  const result = render(
    <WorkspaceDocProvider value={doc}>
      <CodeProjectWorkspaceAttachment document={doc} />
    </WorkspaceDocProvider>,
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
it('activates a Code preview in PiP and skips reselecting the main preview', async () => {
  const f = await attach();
  expect(mock.register).toHaveBeenCalledOnce();
  expect(mock.register).toHaveBeenCalledWith(
    'canvas',
    'alice',
    expect.any(Function),
  );
  await f.open(project, new AbortController().signal);
  expect(mock.opened).toHaveBeenCalledOnce();
  expect(mock.opened).toHaveBeenLastCalledWith(project);
  expect(mock.open).toHaveBeenCalledOnce();
  expect(mock.open).toHaveBeenLastCalledWith(
    {
      id: 'project',
      name: 'Storefront',
      workspaceId: 'canvas',
    },
    false,
    true,
  );
  mock.presented = true;
  await f.open(project, new AbortController().signal);
  expect(mock.opened).toHaveBeenCalledTimes(2);
  expect(mock.opened).toHaveBeenLastCalledWith(project);
  expect(mock.open).toHaveBeenCalledOnce();
  f.unmount();
  expect(mock.unregister).toHaveBeenCalledOnce();
});
it('updates only existing project views in Design without opening or focusing a tab', async () => {
  mock.code = false;
  const f = await attach();
  const signal = new AbortController().signal;
  await f.open(project, signal);
  expect(mock.open).not.toHaveBeenCalled();
  expect(mock.opened).not.toHaveBeenCalled();

  mock.existing = true;
  await f.open(project, signal);
  expect(mock.open).not.toHaveBeenCalled();
  expect(mock.opened).toHaveBeenCalledExactlyOnceWith(project);
});

it('rejects cross-workspace results, cancelled callbacks and a changed account', async () => {
  const f = await attach();
  await expect(
    f.open({ ...project, workspaceId: 'other' }, new AbortController().signal),
  ).rejects.toThrow('workspace-unavailable');
  await expect(f.open(project, AbortSignal.abort())).rejects.toThrow();
  mock.principal = 'bob';
  await expect(f.open(project, new AbortController().signal)).rejects.toThrow(
    'workspace-unavailable',
  );
  expect(mock.open).not.toHaveBeenCalled();
});

it.each([true, false])(
  'reuses a matching URL without duplicating the tab in Code=%s',
  async (code) => {
    mock.code = code;
    mock.address = 'http://localhost:5173/';
    const f = await attach();
    const liveProject: CodeProject = {
      ...project,
      runtime: {
        attemptId: 'preview',
        phase: 'ready',
        url: 'http://localhost:5173',
        step: null,
        error: null,
        logs: '',
        pid: null,
        processGroupId: null,
        logFile: null,
      },
    };
    await f.open(liveProject, new AbortController().signal);
    expect(mock.reload).toHaveBeenCalledOnce();
    expect(mock.open).not.toHaveBeenCalled();
    if (code) expect(mock.select).toHaveBeenCalledExactlyOnceWith('browser');
    else expect(mock.select).not.toHaveBeenCalled();

    mock.existing = true;
    await f.open(liveProject, new AbortController().signal);
    expect(mock.reload).toHaveBeenCalledOnce();
    expect(mock.opened).toHaveBeenCalledExactlyOnceWith(liveProject);
  },
);
