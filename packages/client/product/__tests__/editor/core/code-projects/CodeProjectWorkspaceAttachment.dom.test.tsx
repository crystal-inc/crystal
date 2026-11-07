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
  open: vi.fn(() => true),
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
vi.mock('@/features/editor/core/hooks/useEditorTabActions', () => ({
  useEditorTabActions: () => ({ openCodeProject: mock.open }),
}));
vi.mock('@/features/editor/core/workspace/EditorSpaceContext', () => ({
  useEditorSpace: () => ({}),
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
it('delegates preview openings to the canonical tab action and unregisters on unmount', async () => {
  const f = await attach();
  expect(mock.register).toHaveBeenCalledOnce();
  expect(mock.register).toHaveBeenCalledWith(
    'canvas',
    'alice',
    expect.any(Function),
  );
  f.open(project, new AbortController().signal);
  expect(mock.opened).toHaveBeenCalledOnce();
  expect(mock.opened).toHaveBeenLastCalledWith(project);
  expect(mock.open).toHaveBeenCalledOnce();
  expect(mock.open).toHaveBeenLastCalledWith({
    id: 'project',
    name: 'Storefront',
    workspaceId: 'canvas',
  });
  f.open(project, new AbortController().signal);
  expect(mock.opened).toHaveBeenCalledTimes(2);
  expect(mock.opened).toHaveBeenLastCalledWith(project);
  expect(mock.open).toHaveBeenCalledTimes(2);
  expect(mock.open).toHaveBeenLastCalledWith({
    id: 'project',
    name: 'Storefront',
    workspaceId: 'canvas',
  });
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
  expect(mock.open).not.toHaveBeenCalled();
});
