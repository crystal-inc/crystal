import { render, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CodeProject } from '@repo/api-contracts';
import { CodeProjectWorkspaceAttachment } from '@/features/editor/core/code-projects/CodeProjectWorkspaceAttachment';

const mock = vi.hoisted(() => ({
  doc: null as WorkspaceDoc | null,
  principal: 'alice',
  open: vi.fn(() => true),
  unregister: vi.fn(),
  opened: vi.fn(),
  register: vi.fn(),
  contextKey: 'canvas',
  /** Overrides the current document; `undefined` means the attached one. */
  current: undefined as WorkspaceDoc | null | undefined,
}));
vi.mock('@/features/editor/core/hooks/useEditorTabs', () => ({
  useOptionalEditorTabsOwner: () => ({}),
  useEditorTabsOwner: () => ({
    controller: {
      getSnapshot: () => ({ contextWorkspaceKey: mock.contextKey }),
    },
    previews: { entry: () => ({ opened: mock.opened }) },
  }),
}));
vi.mock('@/features/editor/core/workspace/workspaceViewIdentity', () => ({
  useWorkspaceViewIdentity: () => ({ key: 'canvas' }),
}));
vi.mock('@/features/editor/core/hooks/useEditorTabActions', () => ({
  useEditorTabActions: () => ({ openCodeProject: mock.open }),
}));
vi.mock('@/features/editor/core/workspace/EditorSpaceContext', () => ({
  useEditorSpace: () => ({}),
}));
vi.mock('@/features/editor/core/engine/currentDoc', () => ({
  getCurrentDoc: () => (mock.current === undefined ? mock.doc : mock.current),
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
  mock.contextKey = 'canvas';
  mock.current = undefined;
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
  const result = render(<CodeProjectWorkspaceAttachment document={doc} />);
  return { ...result, open };
}
const project: CodeProject = {
  id: 'project',
  name: 'Storefront',
  workspaceId: 'canvas',
  directory: '/local/project',
  status: 'ready',
};
// a780686e1 moved where the preview opens into openCodeProject itself.
it('opens the preview through the tab actions and records it', async () => {
  const f = await attach();
  expect(mock.register).toHaveBeenCalledWith(
    'canvas',
    'alice',
    expect.any(Function),
  );
  f.open(project, new AbortController().signal);
  expect(mock.open).toHaveBeenLastCalledWith({
    id: 'project',
    name: 'Storefront',
    workspaceId: 'canvas',
  });
  expect(mock.opened).toHaveBeenLastCalledWith(project);
  f.unmount();
  expect(mock.unregister).toHaveBeenCalledOnce();
});
it('rejects cross-workspace results, cancelled callbacks, another tab context, another current document and a changed account', async () => {
  const f = await attach();
  expect(() =>
    f.open({ ...project, workspaceId: 'other' }, new AbortController().signal),
  ).toThrow('workspace-unavailable');
  expect(() => f.open(project, AbortSignal.abort())).toThrow();
  mock.contextKey = 'other';
  expect(() => f.open(project, new AbortController().signal)).toThrow(
    'workspace-unavailable',
  );
  mock.contextKey = 'canvas';
  mock.current = null;
  expect(() => f.open(project, new AbortController().signal)).toThrow(
    'workspace-unavailable',
  );
  mock.current = undefined;
  mock.principal = 'bob';
  expect(() => f.open(project, new AbortController().signal)).toThrow(
    'workspace-unavailable',
  );
  expect(mock.open).not.toHaveBeenCalled();
});

it('reports a preview the tab actions could not open and records nothing', async () => {
  const f = await attach();
  mock.open.mockReturnValueOnce(false);
  expect(() => f.open(project, new AbortController().signal)).toThrow(
    'The project preview could not be opened.',
  );
  expect(mock.opened).not.toHaveBeenCalled();
});
